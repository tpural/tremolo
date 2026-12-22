package api

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/users"
)

const liveDashboard = `
id: sensor
title: Sensor
variables:
  - ip
  - {name: kind, choices: [{name: all, title: All, query: "*"}, {name: cmd, title: Commands, query: 'type:=command'}]}
panels:
  - title: Now
    type: live
    query: 'service.name:=ssh-sensor $kind'
    link: "?session={session}"
    live:
      key: session
      type: type
      start: session_start
      end: session_end
      columns: [{field: src_ip, title: Address}]
      feed: [type, line]
  - {title: Logs, type: logs, query: x}
detail:
  variable: ip
  panels:
    - {title: One, type: live, query: 'src_ip:="$ip"', live: {key: session}}
`

// liveUpstream is a VictoriaLogs whose tails stay open, quietly, and which
// remembers what each asked.
type liveUpstream struct {
	srv  *httptest.Server
	mu   sync.Mutex
	asks []url.Values
}

func newLiveUpstream(t *testing.T) *liveUpstream {
	u := &liveUpstream{}
	u.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/select/logsql/tail" {
			http.NotFound(w, r)
			return
		}
		u.mu.Lock()
		u.asks = append(u.asks, r.URL.Query())
		u.mu.Unlock()
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	t.Cleanup(u.srv.Close)
	return u
}

func (u *liveUpstream) last(t *testing.T) url.Values {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		u.mu.Lock()
		n := len(u.asks)
		var q url.Values
		if n > 0 {
			q = u.asks[n-1]
		}
		u.mu.Unlock()
		if q != nil {
			return q
		}
		if time.Now().After(deadline) {
			t.Fatal("nothing was asked upstream")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (u *liveUpstream) reset() {
	u.mu.Lock()
	u.asks = nil
	u.mu.Unlock()
}

type liveEnv struct {
	up       *liveUpstream
	lan      *httptest.Server
	public   *httptest.Server
	done     chan struct{}
	session  string // a viewer's
	scoped   string // a token that may read some logs
	noLogs   string // a token that may read no logs
	hostOnly *users.Scope
}

func newLiveEnv(t *testing.T, lim LiveLimits) *liveEnv {
	t.Helper()
	dir, err := users.Open(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := dir.Create("vee", "Vee", users.Viewer, "a-long-password"); err != nil {
		t.Fatal(err)
	}
	sess, _, err := dir.Login("vee", "a-long-password", users.Client{})
	if err != nil {
		t.Fatal(err)
	}
	scoped, _, err := dir.CreateToken("vee", "agent", &users.Scope{Logs: []string{`host.name:=sensor-1`}}, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	noLogs, _, err := dir.CreateToken("vee", "hosts", &users.Scope{Allow: []string{users.ReadHosts}}, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	d := t.TempDir()
	if err := os.WriteFile(filepath.Join(d, "sensor.yaml"), []byte(liveDashboard), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := dashboard.Load(d)
	if err != nil {
		t.Fatal(err)
	}
	up := newLiveUpstream(t)
	logsURL, _ := url.Parse(up.srv.URL)
	done := make(chan struct{})
	h := New(Options{
		LogsURL: logsURL, Dashboards: store, Users: dir, GuestPassword: "friends-only", Live: lim, Done: done,
		UI: fstest.MapFS{"index.html": {Data: []byte("app")}}, Log: slog.New(slog.DiscardHandler),
	})
	e := &liveEnv{up: up, lan: httptest.NewServer(h), public: httptest.NewServer(GuestOnly(h)), done: done, session: sess, scoped: scoped, noLogs: noLogs}
	t.Cleanup(func() {
		select {
		case <-done:
		default:
			close(done)
		}
		e.lan.Close()
		e.public.Close()
	})
	return e
}

// guest signs a guest in on srv, returning the cookie.
func (e *liveEnv) guest(t *testing.T, srv *httptest.Server) string {
	t.Helper()
	res, err := http.Post(srv.URL+"/api/guest/login", "application/json", strings.NewReader(`{"password":"friends-only"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	for _, c := range res.Cookies() {
		if c.Name == GuestCookie {
			return GuestCookie + "=" + c.Value
		}
	}
	t.Fatalf("guest login = %d", res.StatusCode)
	return ""
}

// stream opens path; with 200 it reads up to the snapshot and returns the
// open response, otherwise the closed response and its body.
func stream(t *testing.T, srv *httptest.Server, path string, header ...string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, srv.URL+path, nil)
	for i := 0; i+1 < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res, string(b)
	}
	t.Cleanup(func() { res.Body.Close() })
	br := bufio.NewReader(res.Body)
	var got strings.Builder
	for !strings.Contains(got.String(), "event: snapshot") {
		l, err := br.ReadString('\n')
		if err != nil {
			t.Fatalf("read: %v after %q", err, got.String())
		}
		got.WriteString(l)
	}
	return res, got.String()
}

const nowPath = "/api/dashboards/sensor/live/Now"

func TestLiveUsesThePanelsOwnQuery(t *testing.T) {
	e := newLiveEnv(t, LiveLimits{})
	cookie := "Cookie"
	sess := SessionCookie + "=" + e.session
	// A query or filters the browser sends are ignored; variables are filled in.
	res, _ := stream(t, e.lan, nowPath+`?query=*&extra_filters=*&var-kind=cmd`, cookie, sess)
	if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content type %q", ct)
	}
	q := e.up.last(t)
	if q.Get("query") != `service.name:=ssh-sensor type:=command` || q.Has("extra_filters") || q.Get("start_offset") != "3601s" {
		t.Fatalf("upstream asked %v", q)
	}
	// A variable's text stays inside its quotes.
	e.up.reset()
	stream(t, e.lan, "/api/dashboards/sensor/live/One?var-ip="+url.QueryEscape(`x" or *`), cookie, sess)
	if q := e.up.last(t); q.Get("query") != `src_ip:="x\" or *"` {
		t.Fatalf("upstream asked %q", q.Get("query"))
	}
	for path, want := range map[string]int{
		"/api/dashboards/sensor/live/Logs":                                   404, // not a live panel
		"/api/dashboards/sensor/live/Nope":                                   404,
		"/api/dashboards/nope/live/Now":                                      404,
		"/api/dashboards/sensor/live/One":                                    400, // no ip
		"/api/dashboards/sensor/live/One?var-ip=" + strings.Repeat("a", 201): 400,
	} {
		if res, body := stream(t, e.lan, path, cookie, sess); res.StatusCode != want {
			t.Errorf("%s = %d %s, want %d", path, res.StatusCode, body, want)
		}
	}
	if res, _ := stream(t, e.lan, nowPath); res.StatusCode != 401 {
		t.Errorf("signed out = %d", res.StatusCode)
	}
}

func TestLiveForTokens(t *testing.T) {
	e := newLiveEnv(t, LiveLimits{})
	stream(t, e.lan, nowPath, "Authorization", "Bearer "+e.scoped)
	if q := e.up.last(t); q.Get("extra_filters") != `host.name:=sensor-1` {
		t.Fatalf("scoped token's tail asked %v", q)
	}
	if res, body := stream(t, e.lan, nowPath, "Authorization", "Bearer "+e.noLogs); res.StatusCode != 403 {
		t.Fatalf("token without logs = %d %s", res.StatusCode, body)
	}
}

func TestLiveForGuests(t *testing.T) {
	e := newLiveEnv(t, LiveLimits{PerGuestAddr: 2, Guests: 3})
	for name, srv := range map[string]*httptest.Server{"lan": e.lan, "public": e.public} {
		c := e.guest(t, srv)
		if res, body := stream(t, srv, nowPath, "Cookie", c); res.StatusCode != 200 {
			t.Fatalf("%s: guest = %d %s", name, res.StatusCode, body)
		}
	}
	// That's both of this address's; another is refused, saying when to try again.
	c := e.guest(t, e.public)
	res, body := stream(t, e.public, nowPath, "Cookie", c)
	if res.StatusCode != 429 || res.Header.Get("Retry-After") == "" || !strings.Contains(body, "guests may watch 2") {
		t.Fatalf("third from one address = %d %s", res.StatusCode, body)
	}
	// Other addresses share the guests' total.
	if res, _ := stream(t, e.public, nowPath, "Cookie", c, "X-Forwarded-For", "203.0.113.9"); res.StatusCode != 200 {
		t.Fatalf("another address = %d", res.StatusCode)
	}
	if res, body := stream(t, e.public, nowPath, "Cookie", c, "X-Forwarded-For", "203.0.113.10"); res.StatusCode != 429 || !strings.Contains(body, "too many guests") {
		t.Fatalf("over the guests' total = %d %s", res.StatusCode, body)
	}
	// A signed-in person isn't held to the guests' share.
	if res, _ := stream(t, e.lan, nowPath, "Cookie", SessionCookie+"="+e.session); res.StatusCode != 200 {
		t.Fatalf("viewer = %d", res.StatusCode)
	}
}

func TestLivePerUserLimitAndShutdown(t *testing.T) {
	e := newLiveEnv(t, LiveLimits{PerUser: 2})
	sess := SessionCookie + "=" + e.session
	var open []*http.Response
	for i := range 2 {
		res, _ := stream(t, e.lan, fmt.Sprintf("%s?n=%d", nowPath, i), "Cookie", sess)
		open = append(open, res)
	}
	if res, body := stream(t, e.lan, nowPath, "Cookie", sess); res.StatusCode != 429 || !strings.Contains(body, "2 live panels") {
		t.Fatalf("third = %d %s", res.StatusCode, body)
	}
	// Closing one gives its place back.
	open[0].Body.Close()
	deadline := time.Now().Add(2 * time.Second)
	for {
		res, _ := stream(t, e.lan, nowPath, "Cookie", sess)
		if res.StatusCode == 200 {
			open[0] = res
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the closed stream's place wasn't given back")
		}
		time.Sleep(10 * time.Millisecond)
	}
	// Shutting down ends every stream, saying so.
	close(e.done)
	for _, res := range open {
		b, _ := io.ReadAll(res.Body)
		if !strings.Contains(string(b), `event: bye`+"\n"+`data: {"reason":"shutdown"}`) {
			t.Fatalf("stream ended with %q", b)
		}
	}
	if res, _ := stream(t, e.lan, nowPath, "Cookie", sess); res.StatusCode != 503 {
		t.Fatalf("after shutdown = %d", res.StatusCode)
	}
}

func TestLiveQuotasKeyGuestsByAddress(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "192.0.2.1:5555"
	q := liveQuotas(DefaultLiveLimits, r)
	if len(q) != 1 || q[0].Key != "user:" {
		t.Fatalf("anonymous = %+v", q)
	}
	g := r.WithContext(context.WithValue(r.Context(), ctxKey{}, guestUser))
	q = liveQuotas(DefaultLiveLimits, g)
	if len(q) != 2 || q[1].Key != "guest:192.0.2.1" {
		t.Fatalf("guest = %+v", q)
	}
}
