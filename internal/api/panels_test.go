package api

import (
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

const panelsDashboard = `
id: sensor
title: Sensor
variables:
  - ip
  - {name: kind, choices: [{name: all, title: All, query: "*"}, {name: cmd, title: Commands, query: 'type:=command'}]}
panels:
  - {title: Load, query: 'sum(rate(x_total[$__range]))'}
  - {title: Who, type: table, source: logs, query: 'service.name:=ssh-sensor $kind | stats by (src_ip) count() n', columns: [{field: src_ip, title: Address}]}
  - {title: Where, type: countries, query: 'service.name:=ssh-sensor', field: src_ip}
  - type: status
    checks:
      - {title: Quiet, source: logs, query: 'service.name:=ssh-sensor type:=heartbeat', below: 1, problem: p}
      - {title: Up, query: 'up{job="sensor"}', below: 1, problem: p}
detail:
  variable: ip
  panels:
    - {title: Lines, type: logs, query: 'src_ip:="$ip"'}
`

const otherDashboard = `
id: other
title: Other
panels: [{title: Secret, type: logs, query: 'service.name:=payroll'}]
`

const hiddenDashboard = `
id: hiddenone
title: Hidden
hidden: true
variables: [host]
panels: [{title: Host, type: logs, query: 'host.name:="$host"'}]
`

// recorder is an upstream that remembers what it was asked, and holds tails open.
type recorder struct {
	mu   sync.Mutex
	asks []*url.URL
}

func (rec *recorder) last() *url.URL {
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.asks) == 0 {
		return nil
	}
	return rec.asks[len(rec.asks)-1]
}

type panelsEnv struct {
	rec    *recorder
	srv    *httptest.Server
	guest  string
	viewer string
	done   chan struct{}
}

func newPanelsEnv(t *testing.T, lim LiveLimits) *panelsEnv {
	t.Helper()
	rec := &recorder{}
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec.mu.Lock()
		rec.asks = append(rec.asks, r.URL)
		rec.mu.Unlock()
		if strings.HasSuffix(r.URL.Path, "/tail") {
			w.WriteHeader(200)
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		_, _ = io.WriteString(w, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
	}))
	t.Cleanup(up.Close)
	u, _ := url.Parse(up.URL)
	dir, err := users.Open(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := dir.Create("vee", "Vee", users.Viewer, "a-long-password"); err != nil {
		t.Fatal(err)
	}
	sess, _, _ := dir.Login("vee", "a-long-password", users.Client{})
	d := t.TempDir()
	for name, body := range map[string]string{"sensor.yaml": panelsDashboard, "other.yaml": otherDashboard, "hidden.yaml": hiddenDashboard} {
		if err := os.WriteFile(filepath.Join(d, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	store, err := dashboard.Load(d)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	h := New(Options{
		MetricsURL: u, LogsURL: u, Dashboards: store, Users: dir, GuestPassword: "friends-only", Live: lim, Done: done,
		UI: fstest.MapFS{"index.html": {Data: []byte("app")}}, Log: slog.New(slog.DiscardHandler),
	})
	srv := httptest.NewServer(GuestOnly(h))
	lan := httptest.NewServer(h)
	e := &panelsEnv{rec: rec, srv: lan, viewer: SessionCookie + "=" + sess, done: done}
	t.Cleanup(func() {
		select {
		case <-e.done:
		default:
			close(e.done)
		}
		srv.Close()
		lan.Close()
	})
	res, err := http.Post(srv.URL+"/api/guest/login", "application/json", strings.NewReader(`{"password":"friends-only"}`))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	for _, c := range res.Cookies() {
		if c.Name == GuestCookie {
			e.guest = GuestCookie + "=" + c.Value
		}
	}
	return e
}

func (e *panelsEnv) get(t *testing.T, cookie, path string, params url.Values) (int, string) {
	t.Helper()
	if params != nil {
		path += "?" + params.Encode()
	}
	req, _ := http.NewRequest(http.MethodGet, e.srv.URL+path, nil)
	req.Header.Set("Cookie", cookie)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func TestGuestsCanOnlyRunPanelsQueries(t *testing.T) {
	e := newPanelsEnv(t, LiveLimits{})
	// Every raw read is closed to guests, as are pages beyond the dashboards.
	for _, path := range []string{
		"/api/logs/query?query=*", "/api/logs/tail?query=*", "/api/logs/hits?query=*", "/api/logs/field_names?query=*",
		"/api/logs/field_values?query=*&field=x", "/api/metrics/query?query=up", "/api/metrics/query_range?query=up",
		"/api/metrics/labels", "/api/metrics/series?match[]=up", "/api/metrics/label/job/values",
		"/api/traces/query?query=*", "/api/traces/services/x/operations", "/api/traces/trace/abc",
		"/api/hosts", "/api/hosts/x/power", "/api/hosts/x/pods", "/api/alerts", "/api/investigations",
		"/api/investigations/1", "/api/runbooks", "/api/runbooks/x", "/api/runbooks/proposals",
	} {
		if code, _ := e.get(t, e.guest, path, nil); code != 403 && code != 404 {
			t.Errorf("guest GET %s = %d", path, code)
		}
	}
	if e.rec.last() != nil {
		t.Fatalf("a refused read reached upstream: %v", e.rec.last())
	}

	ok := func(cookie, path string, p url.Values, wantQuery string) {
		t.Helper()
		code, body := e.get(t, cookie, path, p)
		if code != 200 {
			t.Fatalf("%s %v = %d %s", path, p, code, body)
		}
		if got := e.rec.last().Query().Get("query"); got != wantQuery {
			t.Fatalf("%s: upstream asked %q, want %q", path, got, wantQuery)
		}
	}
	refused := func(path string, p url.Values) {
		t.Helper()
		if code, body := e.get(t, e.guest, path, p); code != 403 {
			t.Errorf("%s %v = %d %s, want 403", path, p, code, body)
		}
	}

	// The panels' own queries run, filled in as the page fills them.
	ok(e.guest, "/api/dashboards/sensor/metrics/query_range", url.Values{
		"query": {"sum(rate(x_total[3600s]))"}, "range": {"3600"}, "start": {"1"}, "end": {"3601"}, "step": {"60s"},
	}, "sum(rate(x_total[3600s]))")
	ok(e.guest, "/api/dashboards/sensor/logs/query", url.Values{
		"query": {"service.name:=ssh-sensor type:=command | stats by (src_ip) count() n"}, "range": {"3600"}, "var-kind": {"cmd"},
		// Only the endpoint's own parameters go on.
		"extra_filters": {"*"}, "field": {"x"}, "limit": {"10"},
	}, "service.name:=ssh-sensor type:=command | stats by (src_ip) count() n")
	if q := e.rec.last().Query(); q.Has("extra_filters") || q.Has("field") || q.Has("var-kind") || q.Get("limit") != "10" {
		t.Fatalf("upstream got %v", q)
	}
	ok(e.guest, "/api/dashboards/sensor/logs/query", url.Values{
		"query": {"service.name:=ssh-sensor | stats by (src_ip) count() hits | sort by (hits desc) | limit 2000"}, "range": {"3600"},
	}, "service.name:=ssh-sensor | stats by (src_ip) count() hits | sort by (hits desc) | limit 2000")
	ok(e.guest, "/api/dashboards/sensor/logs/query", url.Values{"query": {"service.name:=ssh-sensor type:=heartbeat"}, "range": {"60"}}, "service.name:=ssh-sensor type:=heartbeat")
	ok(e.guest, "/api/dashboards/sensor/metrics/query", url.Values{"query": {`up{job="sensor"}`}, "range": {"60"}}, `up{job="sensor"}`)
	// A variable's value stays inside its quotes.
	ok(e.guest, "/api/dashboards/sensor/logs/query", url.Values{
		"query": {`src_ip:="x\" or *"`}, "range": {"3600"}, "var-ip": {`x" or *`},
	}, `src_ip:="x\" or *"`)

	// Anything else is refused before it goes upstream.
	before := e.rec.last()
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {"*"}, "range": {"3600"}})
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {`src_ip:="x" or *`}, "range": {"3600"}, "var-ip": {`x" or *`}})
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {`src_ip:="x" or *`}, "range": {"3600"}, "var-ip": {`x`}})
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {"service.name:=payroll"}, "range": {"3600"}})
	// A choice is picked by name; its query can't be sent instead.
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {"service.name:=ssh-sensor type:=secret | stats by (src_ip) count() n"}, "range": {"3600"}, "var-kind": {"type:=secret"}})
	refused("/api/dashboards/sensor/logs/query", url.Values{"query": {"service.name:=ssh-sensor | stats by (src_ip) count() hits | sort by (hits desc) | limit 99999"}, "range": {"3600"}})
	refused("/api/dashboards/sensor/logs/hits", url.Values{"query": {`up{job="sensor"}`}, "range": {"60"}})
	refused("/api/dashboards/sensor/metrics/query", url.Values{"query": {"service.name:=ssh-sensor type:=heartbeat"}, "range": {"60"}})
	refused("/api/dashboards/sensor/metrics/query", url.Values{"query": {"sum(rate(x_total[3600s])) or vector(1)"}, "range": {"3600"}})
	if code, _ := e.get(t, e.guest, "/api/dashboards/sensor/logs/query", url.Values{"query": {"*"}}); code != 400 {
		t.Errorf("without a range = %d", code)
	}
	if e.rec.last() != before {
		t.Fatalf("a refused query reached upstream: %v", e.rec.last())
	}

	// Hidden dashboards belong to pages guests don't have.
	for _, path := range []string{"/api/dashboards/hiddenone", "/api/dashboards/hiddenone/logs/query?range=60&var-host=a&query=" + url.QueryEscape(`host.name:="a"`)} {
		if code, _ := e.get(t, e.guest, path, nil); code != 404 {
			t.Errorf("guest %s = %d", path, code)
		}
	}
	// Viewers keep every route, hidden dashboards and the panel routes too.
	ok(e.viewer, "/api/dashboards/hiddenone/logs/query", url.Values{"query": {`host.name:="a"`}, "range": {"60"}, "var-host": {"a"}}, `host.name:="a"`)
	ok(e.viewer, "/api/logs/query", url.Values{"query": {"*"}}, "*")
	if code, _ := e.get(t, e.viewer, "/api/dashboards/hiddenone", nil); code != 200 {
		t.Errorf("viewer hidden dashboard = %d", code)
	}
}

func TestRawTailsShareTheLiveLimits(t *testing.T) {
	e := newPanelsEnv(t, LiveLimits{PerUser: 1})
	req, _ := http.NewRequest(http.MethodGet, e.srv.URL+"/api/logs/tail?query=*", nil)
	req.Header.Set("Cookie", e.viewer)
	res, err := http.DefaultClient.Do(req)
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("first tail = %v %v", res, err)
	}
	if code, body := e.get(t, e.viewer, "/api/logs/tail", url.Values{"query": {"*"}}); code != 429 || !strings.Contains(body, "1 live panels") {
		t.Fatalf("second tail = %d %s", code, body)
	}
	// Shutting down ends it.
	close(e.done)
	finished := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, res.Body)
		close(finished)
	}()
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("tail still open after shutdown")
	}
	res.Body.Close()
}
