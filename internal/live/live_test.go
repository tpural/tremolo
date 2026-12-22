package live

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeLogs is a VictoriaLogs that tails whatever lines a test sends it.
type fakeLogs struct {
	t      *testing.T
	srv    *httptest.Server
	lines  chan string
	tails  atomic.Int32
	open   atomic.Int32
	polls  atomic.Int32
	noTail bool

	mu   sync.Mutex
	reqs []url.Values
}

func newFakeLogs(t *testing.T) *fakeLogs {
	f := &fakeLogs{t: t, lines: make(chan string, 100)}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.reqs = append(f.reqs, r.URL.Query())
		f.mu.Unlock()
		switch r.URL.Path {
		case tailPath:
			if f.noTail {
				http.Error(w, "the query cannot be used in live tailing", http.StatusBadRequest)
				return
			}
			f.tails.Add(1)
			f.open.Add(1)
			defer f.open.Add(-1)
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush()
			for {
				select {
				case <-r.Context().Done():
					return
				case l, ok := <-f.lines:
					if !ok {
						return
					}
					fmt.Fprintln(w, l)
					w.(http.Flusher).Flush()
				}
			}
		case queryPath:
			f.polls.Add(1)
			for {
				select {
				case l := <-f.lines:
					fmt.Fprintln(w, l)
				default:
					return
				}
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeLogs) requests() []url.Values {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]url.Values{}, f.reqs...)
}

func row(t time.Time, fields ...string) string {
	m := map[string]string{"_time": t.UTC().Format(time.RFC3339Nano)}
	for i := 0; i+1 < len(fields); i += 2 {
		m[fields[i]] = fields[i+1]
	}
	b, _ := json.Marshal(m)
	return string(b)
}

var testLimits = Limits{Flush: 20 * time.Millisecond, Linger: 50 * time.Millisecond, Heartbeat: time.Hour, Poll: 20 * time.Millisecond}

func newHub(t *testing.T, f *fakeLogs, lim Limits) *Hub {
	u, _ := url.Parse(f.srv.URL)
	h := New(u, nil, lim, nil)
	t.Cleanup(func() {
		h.Close()
		h.Wait()
	})
	return h
}

var sessions = Source{
	Query: `service.name:=ssh-sensor`, Window: time.Hour, Idle: 10 * time.Minute,
	Key: "session", Type: "type", Start: "session_start", End: "session_end",
	Fields: []string{"session", "type", "src_ip", "line"},
}

// event is one server-sent event.
type event struct {
	Name string
	Data json.RawMessage
}

func next(t *testing.T, s *Sub) event {
	t.Helper()
	select {
	case b := <-s.Frames():
		return parseFrame(t, b)
	case <-time.After(2 * time.Second):
		t.Fatal("no event")
	}
	return event{}
}

func parseFrame(t *testing.T, b []byte) event {
	t.Helper()
	var e event
	for l := range strings.SplitSeq(strings.TrimSpace(string(b)), "\n") {
		if v, ok := strings.CutPrefix(l, "event: "); ok {
			e.Name = v
		}
		if v, ok := strings.CutPrefix(l, "data: "); ok {
			e.Data = json.RawMessage(v)
		}
	}
	return e
}

// until reads events until one is named name and passes ok.
func until[T any](t *testing.T, s *Sub, name string, ok func(T) bool) T {
	t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case b := <-s.Frames():
			e := parseFrame(t, b)
			if e.Name != name {
				continue
			}
			var v T
			if err := json.Unmarshal(e.Data, &v); err != nil {
				t.Fatal(err)
			}
			if ok(v) {
				return v
			}
		case <-deadline:
			t.Fatalf("no %s event as wanted", name)
		}
	}
}

func TestConnectionsComeAndGo(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	s, err := h.Subscribe(sessions)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if e := next(t, s); e.Name != "snapshot" {
		t.Fatalf("first event = %s", e.Name)
	}
	until(t, s, "status", func(v map[string]string) bool { return v["status"] == "live" })

	now := time.Now()
	logs.lines <- row(now, "session", "a1", "type", "session_start", "src_ip", "192.0.2.7", "password", "hunter2")
	logs.lines <- row(now.Add(time.Millisecond), "session", "a1", "type", "command", "line", "uname -a")
	u := until(t, s, "update", func(u update) bool { return len(u.Conns) == 1 && u.Conns[0].Lines == 2 })
	c := u.Conns[0]
	if c.Key != "a1" || !c.Started || c.Fields["src_ip"] != "192.0.2.7" || c.Fields["line"] != "uname -a" {
		t.Fatalf("conn = %+v", c)
	}
	if _, ok := c.Fields["password"]; ok {
		t.Fatal("a field the panel doesn't show was passed on")
	}
	logs.lines <- row(now.Add(2*time.Millisecond), "session", "a1", "type", "session_end")
	until(t, s, "update", func(u update) bool { return len(u.Gone) == 1 && u.Gone[0] == "a1" })
	// A line after the end doesn't bring it back.
	logs.lines <- row(now.Add(3*time.Millisecond), "session", "a1", "type", "assessment")
	u = until(t, s, "update", func(u update) bool { return len(u.Lines) > 0 })
	if len(u.Conns) != 0 {
		t.Fatalf("ended connection came back: %+v", u.Conns)
	}
}

func TestQuietConnectionsGo(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	src := sessions
	src.Idle = 100 * time.Millisecond
	s, _ := h.Subscribe(src)
	defer s.Close()
	logs.lines <- row(time.Now(), "session", "b2", "type", "command")
	until(t, s, "update", func(u update) bool { return len(u.Conns) == 1 })
	until(t, s, "update", func(u update) bool { return len(u.Gone) == 1 && u.Gone[0] == "b2" })
}

func TestWindowIsReadAndSentAsSnapshot(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	old := time.Now().Add(-5 * time.Minute)
	logs.lines <- row(old, "session", "c3", "type", "session_start", "src_ip", "198.51.100.4")
	logs.lines <- row(old.Add(time.Second), "session", "d4", "type", "session_start")
	logs.lines <- row(old.Add(2*time.Second), "session", "d4", "type", "session_end")
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	snap := until(t, s, "snapshot", func(v snapshot) bool { return len(v.Lines) == 3 })
	if len(snap.Conns) != 1 || snap.Conns[0].Key != "c3" || snap.Window != 3600 || snap.Idle != 600 {
		t.Fatalf("snapshot = %+v", snap)
	}
	q := logs.requests()[0]
	if q.Get("query") != sessions.Query || q.Get("start_offset") != "3601s" {
		t.Fatalf("tail asked %v", q)
	}
}

func TestOneUpstreamForEveryone(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	a, _ := h.Subscribe(sessions)
	b, _ := h.Subscribe(sessions)
	defer a.Close()
	defer b.Close()
	until(t, a, "status", func(v map[string]string) bool { return v["status"] == "live" })
	logs.lines <- row(time.Now(), "session", "e5", "type", "command")
	for _, s := range []*Sub{a, b} {
		until(t, s, "update", func(u update) bool { return len(u.Conns) == 1 })
	}
	if n := logs.tails.Load(); n != 1 {
		t.Fatalf("%d upstream tails, want 1", n)
	}
	if streams, feeds := h.Open(); streams != 2 || feeds != 1 {
		t.Fatalf("open = %d streams, %d feeds", streams, feeds)
	}
}

func TestScopeGoesUpstream(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	src := sessions
	src.Extra = `host.name:="sensor-1"`
	s, _ := h.Subscribe(src)
	defer s.Close()
	until(t, s, "status", func(v map[string]string) bool { return v["status"] == "live" })
	if got := logs.requests()[0].Get("extra_filters"); got != src.Extra {
		t.Fatalf("extra_filters = %q", got)
	}
	// A stream without the scope doesn't share the scoped one's upstream.
	o, _ := h.Subscribe(sessions)
	defer o.Close()
	if _, feeds := h.Open(); feeds != 2 {
		t.Fatalf("%d feeds, want 2", feeds)
	}
}

func TestQuotas(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, Limits{Streams: 3, Feeds: 2, Flush: time.Hour, Linger: time.Hour})
	alice := Quota{Key: "user:alice", Max: 2, Busy: "alice has enough"}
	a1, err := h.Subscribe(sessions, alice)
	if err != nil {
		t.Fatal(err)
	}
	a2, _ := h.Subscribe(sessions, alice)
	var busy BusyError
	if _, err := h.Subscribe(sessions, alice); !errors.As(err, &busy) || busy.Reason != "alice has enough" {
		t.Fatalf("third of alice's = %v", err)
	}
	other := sessions
	other.Query = "other"
	third := sessions
	third.Query = "third"
	b, err := h.Subscribe(other)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.Subscribe(sessions); !errors.As(err, &busy) {
		t.Fatalf("over the total = %v", err)
	}
	a2.Close()
	a2.Close() // twice is fine
	if _, err := h.Subscribe(third); !errors.As(err, &busy) || !strings.Contains(busy.Reason, "different") {
		t.Fatalf("over the feeds = %v", err)
	}
	a3, err := h.Subscribe(sessions, alice)
	if err != nil {
		t.Fatalf("after one closed: %v", err)
	}
	for _, s := range []*Sub{a1, a3, b} {
		s.Close()
	}
	if streams, _ := h.Open(); streams != 0 {
		t.Fatalf("%d streams left", streams)
	}
}

func TestFeedStopsAfterLastLeaves(t *testing.T) {
	logs := newFakeLogs(t)
	base := runtime.NumGoroutine()
	h := newHub(t, logs, testLimits)
	s, _ := h.Subscribe(sessions)
	until(t, s, "status", func(v map[string]string) bool { return v["status"] == "live" })
	s.Close()
	// Rejoining within the linger reuses it.
	s, _ = h.Subscribe(sessions)
	s.Close()
	waitFor(t, func() bool { _, feeds := h.Open(); return feeds == 0 && logs.open.Load() == 0 })
	if n := logs.tails.Load(); n != 1 {
		t.Fatalf("%d tails, want 1", n)
	}
	h.Wait()
	waitFor(t, func() bool { return runtime.NumGoroutine() <= base+2 })
}

func TestCloseEndsStreams(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	h.Close()
	select {
	case <-s.Done():
	case <-time.After(time.Second):
		t.Fatal("stream still open")
	}
	if s.Reason() != "shutdown" {
		t.Fatalf("reason = %q", s.Reason())
	}
	if _, err := h.Subscribe(sessions); !errors.Is(err, ErrClosed) {
		t.Fatalf("after close: %v", err)
	}
	h.Wait()
}

func TestSlowStreamIsEnded(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, Limits{Flush: 5 * time.Millisecond, Linger: time.Hour, LinesPerFlush: 1})
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	for i := range 80 {
		logs.lines <- row(time.Now(), "session", fmt.Sprint(i), "type", "command")
		time.Sleep(2 * time.Millisecond)
	}
	select {
	case <-s.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("a stream nobody reads wasn't ended")
	}
	if s.Reason() != "slow" {
		t.Fatalf("reason = %q", s.Reason())
	}
}

func TestBusyFeedDropsLinesButKeepsConnections(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, Limits{Flush: time.Hour, Linger: time.Hour, LinesPerFlush: 2})
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	waitFor(t, func() bool { return logs.open.Load() == 1 })
	now := time.Now()
	for i := range 5 {
		logs.lines <- row(now.Add(time.Duration(i)), "session", fmt.Sprint("k", i), "type", "command")
	}
	f := s.feed
	waitFor(t, func() bool { f.mu.Lock(); defer f.mu.Unlock(); return len(f.conns) == 5 })
	f.flush(time.Now())
	u := until(t, s, "update", func(update) bool { return true })
	if len(u.Lines) != 2 || u.Dropped != 3 || len(u.Conns) != 5 {
		t.Fatalf("update has %d lines, %d dropped, %d conns", len(u.Lines), u.Dropped, len(u.Conns))
	}
}

func TestPollsWhenTailRefuses(t *testing.T) {
	logs := newFakeLogs(t)
	logs.noTail = true
	h := newHub(t, logs, testLimits)
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	until(t, s, "status", func(v map[string]string) bool { return v["status"] == "polling" })
	logs.lines <- row(time.Now(), "session", "f6", "type", "command")
	until(t, s, "update", func(u update) bool { return len(u.Conns) == 1 })
	var q url.Values
	for _, r := range logs.requests() {
		if r.Get("start") != "" {
			q = r
		}
	}
	if !strings.HasPrefix(q.Get("query"), sessions.Query+" | sort by (_time) | limit ") {
		t.Fatalf("poll asked %v", q)
	}
}

func TestReconnectSkipsLinesAlreadySeen(t *testing.T) {
	logs := newFakeLogs(t)
	h := newHub(t, logs, testLimits)
	s, _ := h.Subscribe(sessions)
	defer s.Close()
	f := s.feed
	at := time.Now().Add(-time.Second)
	first := row(at, "session", "g7", "type", "command", "line", "id")
	f.since(time.Now())
	f.ingest([]byte(first), time.Now())
	// A reconnect starts from the newest line's time, so it's read again.
	f.since(time.Now())
	f.ingest([]byte(first), time.Now())
	f.ingest([]byte(row(at, "session", "g7", "type", "command", "line", "w")), time.Now())
	f.ingest([]byte(row(at.Add(-time.Second), "session", "g7", "type", "command", "line", "old")), time.Now())
	f.mu.Lock()
	defer f.mu.Unlock()
	if n := f.conns["g7"].Lines; n != 2 {
		t.Fatalf("g7 has %d lines, want 2", n)
	}
}

func TestClean(t *testing.T) {
	tests := map[string]string{
		"plain":                     "plain",
		"two\nlines\r\tx":           `two\nlines\r\tx`,
		"\x1b[31mred\x07":           `\x1b[31mred\x07`,
		"evil\u202egnp.exe":         `evil\u202egnp.exe`,
		"zero\u200bwidth\ufeff":     `zero\u200bwidth\ufeff`,
		"c1 \u0085 del \x7f":        `c1 \u0085 del \x7f`,
		"bad \xff utf8":             `bad \xff utf8`,
		"kept \uFFFD é 日本":          "kept \uFFFD é 日本",
		"<script>alert(1)</script>": "<script>alert(1)</script>", // text, drawn as text
	}
	for in, want := range tests {
		if got := clean(in, 100); got != want {
			t.Errorf("clean(%q) = %q, want %q", in, got, want)
		}
	}
	if got := clean(strings.Repeat("é", 10), 4); got != "éééé…" {
		t.Errorf("cut = %q", got)
	}
}

func TestLongLinesAreSkipped(t *testing.T) {
	long := `{"_time":"2026-01-01T00:00:00Z","session":"` + strings.Repeat("x", 200) + `"}`
	in := long + "\n" + row(time.Now(), "session", "h8") + "\n"
	br := bufio.NewReaderSize(strings.NewReader(in), 16)
	line, isLong, err := readLine(br, 100)
	if !isLong || line != nil || err != nil {
		t.Fatalf("long line: %q %v %v", line, isLong, err)
	}
	line, isLong, err = readLine(br, 100)
	if isLong || !strings.Contains(string(line), "h8") || err != nil {
		t.Fatalf("next line: %q %v %v", line, isLong, err)
	}
	if _, _, err := readLine(br, 100); !errors.Is(err, io.EOF) {
		t.Fatalf("end: %v", err)
	}
}

func TestServe(t *testing.T) {
	logs := newFakeLogs(t)
	lim := testLimits
	lim.Heartbeat = 20 * time.Millisecond
	h := newHub(t, logs, lim)
	served := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(served)
		s, err := h.Subscribe(sessions)
		if err != nil {
			t.Error(err)
			return
		}
		h.Serve(w, r, s)
	}))
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content type %q", ct)
	}
	br := bufio.NewReader(res.Body)
	var got strings.Builder
	for !strings.Contains(got.String(), ": ping") {
		l, err := br.ReadString('\n')
		if err != nil {
			t.Fatalf("read: %v (so far %q)", err, got.String())
		}
		got.WriteString(l)
	}
	if !strings.Contains(got.String(), "event: snapshot") {
		t.Fatalf("no snapshot in %q", got.String())
	}
	// The browser going ends the stream and gives its place back.
	cancel()
	res.Body.Close()
	select {
	case <-served:
	case <-time.After(2 * time.Second):
		t.Fatal("handler still running after the browser went")
	}
	waitFor(t, func() bool { streams, _ := h.Open(); return streams == 0 })
}

func TestServeEndsAtLifetime(t *testing.T) {
	logs := newFakeLogs(t)
	lim := testLimits
	lim.Lifetime = 50 * time.Millisecond
	h := newHub(t, logs, lim)
	s, _ := h.Subscribe(sessions)
	rec := httptest.NewRecorder()
	h.Serve(rec, httptest.NewRequest(http.MethodGet, "/", nil), s)
	if !strings.Contains(rec.Body.String(), "event: bye\ndata: {\"reason\":\"renew\"}") {
		t.Fatalf("body = %q", rec.Body.String())
	}
	if streams, _ := h.Open(); streams != 0 {
		t.Fatal("stream still counted")
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
