// Package live follows log lines as they arrive in VictoriaLogs and passes
// them on to browsers as server-sent events. Browsers name a panel; the
// query is the panel's own, so a stream can't read anything its viewer
// couldn't already.
//
// Each distinct query has one upstream tail, shared by everyone watching it.
// It keeps the connections it has seen (lines tied together by a key field,
// such as a session id) and the newest lines, so a browser that joins starts
// with what's happening now. Everything in the lines is treated as untrusted:
// only the panel's fields are passed on, each cut short and with control
// characters replaced.
package live

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"sync"
	"time"
)

// Limits bound what live streams may cost. Zero values take DefaultLimits'.
type Limits struct {
	// Streams is how many may be open at once, everyone's together.
	Streams int
	// Feeds is how many distinct queries may be followed at once.
	Feeds int
	// Lifetime ends a stream, which the browser then opens again. That
	// checks its sign-in again.
	Lifetime time.Duration
	// Heartbeat is how often a quiet stream sends a comment, so proxies and
	// browsers keep it open and a gone browser is noticed.
	Heartbeat time.Duration
	// WriteTimeout ends a stream whose browser doesn't take what's sent.
	WriteTimeout time.Duration
	// Flush is how often changes are sent.
	Flush time.Duration
	// LinesPerFlush is how many feed lines a flush sends; more are counted
	// as dropped, though connections still follow them.
	LinesPerFlush int
	// MaxLine is the most bytes of one log line read from upstream; longer
	// lines are skipped.
	MaxLine int
	// MaxValue is the most characters of a field's value passed on.
	MaxValue int
	// Feed is how many of the newest lines a new stream starts with.
	Feed int
	// Conns is how many connections a feed keeps; the quietest go first.
	Conns int
	// Linger keeps a feed's upstream open after its last stream closes, so
	// a reload picks up where it was.
	Linger time.Duration
	// Poll is how often to ask when VictoriaLogs can't tail the query.
	Poll time.Duration
}

// DefaultLimits suit a few people watching a handful of panels.
var DefaultLimits = Limits{
	Streams: 64, Feeds: 16, Lifetime: 30 * time.Minute, Heartbeat: 15 * time.Second, WriteTimeout: 10 * time.Second,
	Flush: time.Second, LinesPerFlush: 50, MaxLine: 64 << 10, MaxValue: 300, Feed: 100, Conns: 200,
	Linger: 20 * time.Second, Poll: 5 * time.Second,
}

func (l Limits) withDefaults() Limits {
	d := DefaultLimits
	pick := func(v *int, def int) {
		if *v <= 0 {
			*v = def
		}
	}
	pickD := func(v *time.Duration, def time.Duration) {
		if *v <= 0 {
			*v = def
		}
	}
	pick(&l.Streams, d.Streams)
	pick(&l.Feeds, d.Feeds)
	pickD(&l.Lifetime, d.Lifetime)
	pickD(&l.Heartbeat, d.Heartbeat)
	pickD(&l.WriteTimeout, d.WriteTimeout)
	pickD(&l.Flush, d.Flush)
	pick(&l.LinesPerFlush, d.LinesPerFlush)
	pick(&l.MaxLine, d.MaxLine)
	pick(&l.MaxValue, d.MaxValue)
	pick(&l.Feed, d.Feed)
	pick(&l.Conns, d.Conns)
	pickD(&l.Linger, d.Linger)
	pickD(&l.Poll, d.Poll)
	return l
}

// Source is what a feed follows: a panel's query, filled in, and how to read
// its lines.
type Source struct {
	Query string
	// Extra is VictoriaLogs' extra_filters: an assistant token's scope, which
	// every line must also match.
	Extra string
	// Window is how far back to read when the feed starts.
	Window time.Duration
	// Key ties lines into one connection; Type says what a line is, and
	// Start and End are its values on lines that open and close one.
	Key, Type, Start, End string
	// Idle is how long a connection may be quiet before it's taken as gone.
	Idle time.Duration
	// Fields are the only fields passed on.
	Fields []string
}

func (s Source) id() string {
	b, _ := json.Marshal(s)
	return string(b)
}

// Quota is a count of streams, such as one user's, and the most it may reach.
type Quota struct {
	Key string
	Max int
	// Busy says why a stream is refused when Max is reached.
	Busy string
}

// BusyError refuses a stream because a limit is reached.
type BusyError struct{ Reason string }

func (e BusyError) Error() string { return e.Reason }

// ErrClosed refuses streams once the hub is shutting down.
var ErrClosed = errors.New("shutting down")

// Hub runs feeds and the streams that watch them.
type Hub struct {
	base   *url.URL
	client *http.Client
	lim    Limits
	log    *slog.Logger

	mu     sync.Mutex
	closed bool
	feeds  map[string]*feed
	total  int
	counts map[string]int
	wg     sync.WaitGroup
}

// New returns a hub that reads VictoriaLogs at base.
func New(base *url.URL, transport http.RoundTripper, lim Limits, log *slog.Logger) *Hub {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Hub{
		base: base, client: &http.Client{Transport: transport}, lim: lim.withDefaults(), log: log,
		feeds: map[string]*feed{}, counts: map[string]int{},
	}
}

// Limits are the hub's limits, with defaults filled in.
func (h *Hub) Limits() Limits { return h.lim }

// Subscribe opens a stream of src, counted against each quota. The stream
// starts with a snapshot. Close it when done.
func (h *Hub) Subscribe(src Source, quotas ...Quota) (*Sub, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return nil, ErrClosed
	}
	if h.total >= h.lim.Streams {
		return nil, BusyError{"too many live streams are open; try again in a minute"}
	}
	for _, q := range quotas {
		if h.counts[q.Key] >= q.Max {
			return nil, BusyError{q.Busy}
		}
	}
	id := src.id()
	f := h.feeds[id]
	if f == nil {
		if len(h.feeds) >= h.lim.Feeds {
			return nil, BusyError{"too many different live panels are open; try again in a minute"}
		}
		f = h.start(id, src)
	}
	h.total++
	keys := make([]string, len(quotas))
	for i, q := range quotas {
		h.counts[q.Key]++
		keys[i] = q.Key
	}
	s := &Sub{hub: h, feed: f, quotas: keys, ch: make(chan []byte, 32), done: make(chan struct{})}
	f.join(s)
	return s, nil
}

// Hold counts a stream that isn't a feed's, such as a raw log tail, against
// the same limits: the total and each quota. Call release when it ends.
func (h *Hub) Hold(quotas ...Quota) (release func(), err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return nil, ErrClosed
	}
	if h.total >= h.lim.Streams {
		return nil, BusyError{"too many live streams are open; try again in a minute"}
	}
	for _, q := range quotas {
		if h.counts[q.Key] >= q.Max {
			return nil, BusyError{q.Busy}
		}
	}
	h.total++
	keys := make([]string, len(quotas))
	for i, q := range quotas {
		h.counts[q.Key]++
		keys[i] = q.Key
	}
	var once sync.Once
	return func() { once.Do(func() { h.release(keys) }) }, nil
}

func (h *Hub) release(keys []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.total--
	for _, k := range keys {
		if h.counts[k]--; h.counts[k] <= 0 {
			delete(h.counts, k)
		}
	}
}

// Open is how many streams and feeds are open, for tests and metrics.
func (h *Hub) Open() (streams, feeds int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.total, len(h.feeds)
}

// Close ends every stream and feed, and refuses new ones. Wait waits for
// their goroutines.
func (h *Hub) Close() {
	h.mu.Lock()
	h.closed = true
	feeds := h.feeds
	h.feeds = map[string]*feed{}
	h.mu.Unlock()
	for _, f := range feeds {
		f.stop("shutdown")
	}
}

// Wait waits until every feed's goroutines have returned.
func (h *Hub) Wait() { h.wg.Wait() }

// Sub is one browser's stream.
type Sub struct {
	hub    *Hub
	feed   *feed
	quotas []string
	ch     chan []byte
	done   chan struct{}
	reason string

	endOnce, closeOnce sync.Once
}

// Frames are the server-sent events to write, each complete.
func (s *Sub) Frames() <-chan []byte { return s.ch }

// Done is closed when the hub ends the stream; Reason then says why.
func (s *Sub) Done() <-chan struct{} { return s.done }

// Reason is why the hub ended the stream: "slow", "shutdown" or "closed".
func (s *Sub) Reason() string {
	select {
	case <-s.done:
		return s.reason
	default:
		return ""
	}
}

func (s *Sub) end(reason string) {
	s.endOnce.Do(func() {
		s.reason = reason
		close(s.done)
	})
}

// Close leaves the feed and gives back the stream's place.
func (s *Sub) Close() {
	s.closeOnce.Do(func() {
		s.end("closed")
		s.feed.leave(s)
		s.hub.release(s.quotas)
	})
}

// start begins following src. h.mu is held.
func (h *Hub) start(id string, src Source) *feed {
	ctx, cancel := context.WithCancel(context.Background())
	f := &feed{
		hub: h, id: id, src: src, cancel: cancel, subs: map[*Sub]struct{}{},
		conns: map[string]*Conn{}, ended: map[string]time.Time{}, dirty: map[string]bool{},
		seen: map[uint64]bool{}, began: time.Now(), status: "connecting",
	}
	h.feeds[id] = f
	h.wg.Add(2)
	go func() {
		defer h.wg.Done()
		f.fetch(ctx)
	}()
	go func() {
		defer h.wg.Done()
		f.flushEvery(ctx)
	}()
	return f
}

// expire stops f if nobody joined it since its last stream closed.
func (h *Hub) expire(f *feed) {
	h.mu.Lock()
	f.mu.Lock()
	f.linger = nil
	idle := len(f.subs) == 0 && h.feeds[f.id] == f
	if idle {
		delete(h.feeds, f.id)
	}
	f.mu.Unlock()
	h.mu.Unlock()
	if idle {
		f.stop("closed")
	}
}
