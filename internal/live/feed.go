package live

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Conn is one connection: the lines with the same key.
type Conn struct {
	Key string `json:"key"`
	// Start is its first line's time, or its start line's when there is one.
	Start time.Time `json:"start"`
	// Last is its newest line's time.
	Last time.Time `json:"last"`
	// Started says its start line was seen; without one it began before the
	// feed's window.
	Started bool `json:"started"`
	// Fields hold the newest value of each field.
	Fields map[string]string `json:"fields"`
	Lines  int               `json:"lines"`
}

// Line is one log line, with only the panel's fields.
type Line struct {
	Time   time.Time         `json:"time"`
	Key    string            `json:"key,omitempty"`
	Fields map[string]string `json:"fields"`
}

// historySlack is how far before a feed started a line may be and still
// count as new rather than read from its window.
const historySlack = 15 * time.Second

type feed struct {
	hub    *Hub
	id     string
	src    Source
	cancel context.CancelFunc

	mu      sync.Mutex
	subs    map[*Sub]struct{}
	linger  *time.Timer
	stopped bool
	// opened is when the current tail began answering, until it's called live.
	opened time.Time
	status string

	conns map[string]*Conn
	// ended are connections whose end line was seen, so later lines don't
	// bring them back.
	ended map[string]time.Time
	ring  []Line
	// Changes since the last flush.
	pending []Line
	dropped int
	dirty   map[string]bool
	gone    []string
	// reset sends everyone a new snapshot, after lines from the window.
	reset bool

	began time.Time
	// last is the newest line's time and seen the lines at that time, so
	// those read again after a reconnect are skipped; resume is last when
	// the current read began.
	last, resume time.Time
	seen         map[uint64]bool
}

// join adds s, starting it with a snapshot. h.mu is held.
func (f *feed) join(s *Sub) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.linger != nil {
		f.linger.Stop()
		f.linger = nil
	}
	s.ch <- f.snapshotFrame()
	f.subs[s] = struct{}{}
}

func (f *feed) leave(s *Sub) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.subs, s)
	if len(f.subs) == 0 && f.linger == nil && !f.stopped {
		f.linger = time.AfterFunc(f.hub.lim.Linger, func() { f.hub.expire(f) })
	}
}

// stop ends the feed and every stream of it.
func (f *feed) stop(reason string) {
	f.cancel()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.stopped = true
	if f.linger != nil {
		f.linger.Stop()
		f.linger = nil
	}
	for s := range f.subs {
		s.end(reason)
	}
	clear(f.subs)
}

// send gives every stream a frame; one that hasn't taken the last few is
// too slow and is ended, to open again with a snapshot. f.mu is held.
func (f *feed) send(frame []byte) {
	for s := range f.subs {
		select {
		case s.ch <- frame:
		default:
			delete(f.subs, s)
			s.end("slow")
		}
	}
}

func frame(event string, v any) []byte {
	b, _ := json.Marshal(v)
	return []byte("event: " + event + "\ndata: " + string(b) + "\n\n")
}

type snapshot struct {
	Status string  `json:"status"`
	Conns  []*Conn `json:"conns"`
	Lines  []Line  `json:"lines"`
	// Idle and Window are in seconds.
	Idle   int `json:"idle"`
	Window int `json:"window"`
}

// snapshotFrame is everything a new stream starts with. f.mu is held.
func (f *feed) snapshotFrame() []byte {
	conns := make([]*Conn, 0, len(f.conns))
	for _, c := range f.conns {
		conns = append(conns, c)
	}
	slices.SortFunc(conns, func(a, b *Conn) int { return b.Start.Compare(a.Start) })
	return frame("snapshot", snapshot{
		Status: f.status, Conns: conns, Lines: append([]Line{}, f.ring...),
		Idle: int(f.src.Idle / time.Second), Window: int(f.src.Window / time.Second),
	})
}

type update struct {
	Conns   []*Conn  `json:"conns,omitempty"`
	Gone    []string `json:"gone,omitempty"`
	Lines   []Line   `json:"lines,omitempty"`
	Dropped int      `json:"dropped,omitempty"`
}

func (f *feed) setStatus(st string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.status == st {
		return
	}
	f.status = st
	f.send(frame("status", map[string]string{"status": st}))
}

func (f *feed) flushEvery(ctx context.Context) {
	t := time.NewTicker(f.hub.lim.Flush)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			f.flush(now)
		}
	}
}

// flush ends quiet connections and sends what changed.
func (f *feed) flush(now time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for k, c := range f.conns {
		if now.Sub(c.Last) > f.src.Idle {
			f.drop(k)
		}
	}
	if !f.opened.IsZero() && now.Sub(f.opened) >= f.hub.lim.Flush {
		f.opened = time.Time{}
		if f.status != "live" {
			f.status = "live"
			if !f.reset {
				f.send(frame("status", map[string]string{"status": "live"}))
			}
		}
	}
	switch {
	case f.reset:
		f.send(f.snapshotFrame())
	case len(f.dirty) > 0 || len(f.gone) > 0 || len(f.pending) > 0 || f.dropped > 0:
		u := update{Gone: f.gone, Lines: f.pending, Dropped: f.dropped}
		for k := range f.dirty {
			u.Conns = append(u.Conns, f.conns[k])
		}
		f.send(frame("update", u))
	}
	f.reset, f.pending, f.dropped, f.gone = false, nil, 0, nil
	clear(f.dirty)
}

// drop forgets a connection. f.mu is held.
func (f *feed) drop(key string) {
	if _, ok := f.conns[key]; !ok {
		return
	}
	delete(f.conns, key)
	delete(f.dirty, key)
	f.gone = append(f.gone, key)
}

// ingest takes one raw line from upstream.
func (f *feed) ingest(raw []byte, now time.Time) {
	var row map[string]any
	if err := json.Unmarshal(raw, &row); err != nil {
		return
	}
	t, err := time.Parse(time.RFC3339Nano, str(row["_time"]))
	if err != nil {
		t = now
	}
	h := fnv.New64a()
	h.Write(raw)
	sum := h.Sum64()

	f.mu.Lock()
	defer f.mu.Unlock()
	if t.Before(f.resume) || t.Equal(f.resume) && f.seen[sum] {
		return
	}
	switch {
	case t.After(f.last):
		f.last = t
		clear(f.seen)
		f.seen[sum] = true
	case t.Equal(f.last) && len(f.seen) < 1000:
		f.seen[sum] = true
	}

	line := Line{Time: t, Fields: map[string]string{}}
	for _, name := range f.src.Fields {
		if v := clean(str(row[name]), f.hub.lim.MaxValue); v != "" {
			line.Fields[name] = v
		}
	}
	line.Key = line.Fields[f.src.Key]
	f.ring = append(f.ring, line)
	if over := len(f.ring) - f.hub.lim.Feed; over > 0 {
		f.ring = slices.Delete(f.ring, 0, over)
	}
	if t.Before(f.began.Add(-historySlack)) {
		f.reset = true
	} else if len(f.pending) < f.hub.lim.LinesPerFlush {
		f.pending = append(f.pending, line)
	} else {
		f.dropped++
	}
	f.track(line, now)
}

// track updates the connection a line belongs to. f.mu is held.
func (f *feed) track(line Line, now time.Time) {
	key := line.Key
	if key == "" {
		return
	}
	typ := line.Fields[f.src.Type]
	if f.src.End != "" && typ == f.src.End {
		f.drop(key)
		f.ended[key] = now
		if len(f.ended) > 4*f.hub.lim.Conns {
			for k, at := range f.ended {
				if now.Sub(at) > f.src.Idle || len(f.ended) > 4*f.hub.lim.Conns {
					delete(f.ended, k)
				}
			}
		}
		return
	}
	if _, ok := f.ended[key]; ok {
		return
	}
	c := f.conns[key]
	if c == nil {
		if len(f.conns) >= f.hub.lim.Conns {
			var quiet *Conn
			for _, o := range f.conns {
				if quiet == nil || o.Last.Before(quiet.Last) {
					quiet = o
				}
			}
			f.drop(quiet.Key)
		}
		c = &Conn{Key: key, Start: line.Time, Last: line.Time, Fields: map[string]string{}}
		f.conns[key] = c
	}
	if f.src.Start != "" && typ == f.src.Start {
		c.Started = true
		c.Start = line.Time
	}
	if line.Time.Before(c.Start) && !c.Started {
		c.Start = line.Time
	}
	if line.Time.After(c.Last) {
		c.Last = line.Time
	}
	for k, v := range line.Fields {
		c.Fields[k] = v
	}
	c.Lines++
	f.dirty[key] = true
}

func str(v any) string {
	switch v := v.(type) {
	case nil:
		return ""
	case string:
		return v
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(v)
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// clean makes an untrusted value safe to show as one line of text. Control
// characters, bytes that aren't UTF-8, and characters that are invisible or
// reorder text (bidi overrides, zero-width ones) are written as visible
// escapes such as \x1b, \n or \u202e, and it's cut to about max characters.
func clean(s string, max int) string {
	if s == "" {
		return ""
	}
	var b strings.Builder
	n := 0
	for i, r := range s {
		if n >= max {
			b.WriteString("…")
			break
		}
		var esc string
		switch {
		case r == utf8.RuneError && !strings.HasPrefix(s[i:], "\uFFFD"):
			esc = fmt.Sprintf("\\x%02x", s[i])
		case r == '\n':
			esc = `\n`
		case r == '\r':
			esc = `\r`
		case r == '\t':
			esc = `\t`
		case r < 0x20, r == 0x7f:
			esc = fmt.Sprintf("\\x%02x", r)
		case r > 0x7f && r < 0xa0, r == 0x061c, r >= 0x200b && r <= 0x200f, r >= 0x2028 && r <= 0x202e,
			r >= 0x2060 && r <= 0x2069, r == 0xfeff:
			esc = fmt.Sprintf("\\u%04x", r)
		}
		if esc != "" {
			b.WriteString(esc)
			n += len(esc)
			continue
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

// errNoTail says VictoriaLogs can't tail the query, or has no tail endpoint.
var errNoTail = errors.New("can't tail")

// fetch reads upstream until ctx ends: tailing it, or polling when it can't
// be tailed, and reconnecting with backoff.
func (f *feed) fetch(ctx context.Context) {
	polling := false
	backoff := time.Second
	for ctx.Err() == nil {
		began := time.Now()
		var err error
		if polling {
			err = f.poll(ctx)
		} else {
			err = f.tail(ctx)
		}
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, errNoTail) && !polling {
			f.hub.log.Info("live: polling, as the query can't be tailed", "err", err)
			polling = true
			continue
		}
		if time.Since(began) > time.Minute {
			backoff = time.Second
		}
		f.hub.log.Warn("live: upstream", "err", err)
		f.mu.Lock()
		f.opened = time.Time{}
		f.mu.Unlock()
		f.setStatus("reconnecting")
		wait := backoff/2 + rand.N(backoff/2+1)
		backoff = min(2*backoff, 30*time.Second)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// since is how far back a read should start: the window at first, then
// from the newest line seen.
func (f *feed) since(now time.Time) time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resume = f.last
	from := now.Add(-f.src.Window)
	if f.last.After(from) {
		from = f.last
	}
	return from
}

func (f *feed) get(ctx context.Context, path string, q map[string]string) (*http.Response, error) {
	u := *f.hub.base
	u.Path = strings.TrimRight(u.Path, "/") + path
	vals := u.Query()
	for k, v := range q {
		vals.Set(k, v)
	}
	if f.src.Extra != "" {
		vals.Set("extra_filters", f.src.Extra)
	}
	u.RawQuery = vals.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	res, err := f.hub.client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		res.Body.Close()
		err := fmt.Errorf("%s: %s: %s", path, res.Status, strings.TrimSpace(string(body)))
		if path == tailPath && (res.StatusCode == http.StatusBadRequest || res.StatusCode == http.StatusNotFound) {
			err = fmt.Errorf("%w: %w", errNoTail, err)
		}
		return nil, err
	}
	return res, nil
}

const (
	tailPath  = "/select/logsql/tail"
	queryPath = "/select/logsql/query"
)

func (f *feed) tail(ctx context.Context) error {
	now := time.Now()
	from := f.since(now)
	q := map[string]string{"query": f.src.Query}
	if off := now.Sub(from); off > time.Second {
		q["start_offset"] = strconv.FormatInt(int64(off/time.Second)+1, 10) + "s"
	}
	res, err := f.get(ctx, tailPath, q)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	// It's live once the lines of the window, which come first, are in.
	f.mu.Lock()
	f.opened = time.Now()
	f.mu.Unlock()
	return f.read(res.Body)
}

// pollRows is the most lines one poll reads; the next one goes on from there.
const pollRows = 500

func (f *feed) poll(ctx context.Context) error {
	for {
		now := time.Now()
		from := f.since(now)
		res, err := f.get(ctx, queryPath, map[string]string{
			"query": f.src.Query + " | sort by (_time) | limit " + strconv.Itoa(pollRows),
			"start": from.UTC().Format(time.RFC3339Nano), "end": now.UTC().Format(time.RFC3339Nano),
		})
		if err != nil {
			return err
		}
		err = f.read(res.Body)
		res.Body.Close()
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		f.setStatus("polling")
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(f.hub.lim.Poll):
		}
	}
}

// read takes lines until r ends, skipping any over MaxLine bytes.
func (f *feed) read(r io.Reader) error {
	br := bufio.NewReaderSize(r, 16<<10)
	for {
		line, long, err := readLine(br, f.hub.lim.MaxLine)
		if len(line) > 0 && !long {
			f.ingest(line, time.Now())
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				return io.EOF
			}
			return err
		}
	}
}

// readLine reads up to a new line, keeping at most max bytes; long says it
// had more.
func readLine(r *bufio.Reader, max int) (line []byte, long bool, err error) {
	for {
		chunk, err := r.ReadSlice('\n')
		if !long {
			if len(line)+len(chunk) > max+1 {
				long, line = true, nil
			} else {
				line = append(line, chunk...)
			}
		}
		if !errors.Is(err, bufio.ErrBufferFull) {
			return line, long, err
		}
	}
}
