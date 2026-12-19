package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/tpural/tremolo/internal/alerts"
	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/state"
	"github.com/tpural/tremolo/internal/users"
)

func TestGuest(t *testing.T) {
	dir, err := users.Open(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := dir.Bootstrap("admin-password"); err != nil {
		t.Fatal(err)
	}
	adminSession, _, err := dir.Login("admin", "admin-password", users.Client{})
	if err != nil {
		t.Fatal(err)
	}
	adminToken, _, err := dir.CreateToken("admin", "script", nil, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	store, _ := dashboard.Load("")
	db, err := state.Open("")
	if err != nil {
		t.Fatal(err)
	}
	h := New(Options{
		Dashboards: store, Users: dir, DB: db, Log: slog.New(slog.DiscardHandler), GuestPassword: "friends-only",
		UI: fstest.MapFS{"index.html": {Data: []byte("app")}},
	})
	lan := httptest.NewServer(h)
	t.Cleanup(lan.Close)
	public := httptest.NewServer(GuestOnly(h))
	t.Cleanup(public.Close)

	client := func() *http.Client {
		jar, _ := cookiejar.New(nil)
		return &http.Client{Jar: jar}
	}
	do := func(c *http.Client, srv *httptest.Server, method, path, body string, header ...string) (int, string) {
		t.Helper()
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		for i := 0; i+1 < len(header); i += 2 {
			req.Header.Set(header[i], header[i+1])
		}
		resp, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}

	// Guests sign in with the shared password, on either listener.
	for name, srv := range map[string]*httptest.Server{"lan": lan, "public": public} {
		c := client()
		if code, _ := do(c, srv, "POST", "/api/guest/login", `{"password":"nope"}`); code != 401 {
			t.Errorf("%s: wrong guest password = %d", name, code)
		}
		if code, body := do(c, srv, "POST", "/api/guest/login", `{"password":"friends-only"}`); code != 200 || !strings.Contains(body, `"role":"guest"`) {
			t.Fatalf("%s: guest login = %d %s", name, code, body)
		}
		for path, want := range map[string]int{
			"/":                          200,
			"/api/me":                    200,
			"/api/dashboards":            200,
			"/api/storage":               403,
			"/api/maintenance":           403,
			"/api/calendar":              403,
			"/api/agents":                403,
			"/api/coverage":              403,
			"/api/users":                 403,
			"/api/teams":                 403,
			"/api/audit":                 403,
			"/api/me/tokens":             403,
			"/api/me/sessions":           403,
			"/api/frontend":              403,
			"/api/alerts/history":        403,
			"/api/metrics/label/x/extra": 403,
		} {
			// Routes this test doesn't turn on are 404s: also nothing.
			if code, _ := do(c, srv, "GET", path, ""); code != want && (want != 403 || code != 404) {
				t.Errorf("%s: guest GET %s = %d, want %d", name, path, code, want)
			}
		}
		for _, w := range []struct{ method, path, body string }{
			{"POST", "/api/me/tokens", `{"name":"keep"}`},
			{"POST", "/api/me/password", `{"old":"friends-only","password":"mine-now-1"}`},
			{"PUT", "/api/me", `{"displayName":"x"}`},
			{"POST", "/api/alerts/ack", `{}`},
			{"POST", "/api/runbooks", `{}`},
			{"PUT", "/api/runbooks/x", `{}`},
			{"POST", "/api/investigations/1/close", `{}`},
			{"POST", "/api/investigations/1/events", `{}`},
			{"POST", "/api/agents/pause", `{}`},
			{"POST", "/mcp", `{}`},
		} {
			if code, _ := do(c, srv, w.method, w.path, w.body); code != 403 {
				t.Errorf("%s: guest %s %s = %d, want 403", name, w.method, w.path, code)
			}
		}
		if code, _ := do(c, srv, "POST", "/api/logout", ""); code != 204 {
			t.Errorf("%s: guest logout = %d", name, code)
		}
		if code, _ := do(c, srv, "GET", "/api/me", ""); code != 401 {
			t.Errorf("%s: after guest logout = %d", name, code)
		}
	}

	// The public listener takes no account's sign-in: not a password, a
	// session or a token.
	c := client()
	if code, _ := do(c, public, "POST", "/api/login", `{"name":"admin","password":"admin-password"}`); code != 403 {
		t.Errorf("public admin login = %d", code)
	}
	for _, path := range []string{"/api/setup", "/api/ack/anything"} {
		if code, _ := do(c, public, "GET", path, ""); code != 403 && code != 404 {
			t.Errorf("public GET %s = %d", path, code)
		}
	}
	if code, _ := do(c, public, "GET", "/api/dashboards", "", "Authorization", "Bearer "+adminToken); code != 401 {
		t.Errorf("public with an admin token = %d", code)
	}
	if code, _ := do(c, public, "GET", "/api/dashboards", "", "Cookie", SessionCookie+"="+adminSession); code != 401 {
		t.Errorf("public with an admin session = %d", code)
	}
	// Both together: the guest cookie stays a guest.
	do(c, public, "POST", "/api/guest/login", `{"password":"friends-only"}`)
	if code, _ := do(c, public, "GET", "/api/users", "", "Authorization", "Bearer "+adminToken); code != 403 {
		t.Errorf("public guest with an admin token = %d", code)
	}
	// On the LAN the admin is unaffected.
	if code, _ := do(client(), lan, "GET", "/api/users", "", "Authorization", "Bearer "+adminToken); code != 200 {
		t.Errorf("lan admin token = %d", code)
	}

	// Wrong passwords are limited across everyone; then even the right one waits.
	c = client()
	for range guestMaxFailures {
		do(c, public, "POST", "/api/guest/login", `{"password":"guess"}`)
	}
	if code, _ := do(c, public, "POST", "/api/guest/login", `{"password":"friends-only"}`); code != 429 {
		t.Errorf("after %d failures = %d, want 429", guestMaxFailures, code)
	}
}

func TestGuestCookie(t *testing.T) {
	now := time.Now()
	v := guestCookieValue("pw-one", now.Add(time.Hour))
	if !validGuest("pw-one", v, now) {
		t.Error("fresh cookie refused")
	}
	if validGuest("pw-two", v, now) {
		t.Error("cookie survived a password change")
	}
	if validGuest("pw-one", v, now.Add(2*time.Hour)) {
		t.Error("expired cookie accepted")
	}
	if validGuest("", guestCookieValue("", now.Add(time.Hour)), now) {
		t.Error("cookie accepted with guests off")
	}
	e, _, _ := strings.Cut(v, ".")
	forged := strings.Replace(v, e, e+"0", 1)
	if validGuest("pw-one", forged, now) {
		t.Error("cookie with a changed expiry accepted")
	}
}

func TestForGuest(t *testing.T) {
	s := alerts.Snapshot{
		Alerts: []alerts.Alert{{
			ID: "a1", Rule: "disk-full", Summary: "mm02 at 91%", Severity: "warn", State: "firing",
			AckToken: "secret-ack", Tokens: map[string]string{"tim": "secret-tim"}, AckedBy: "tim",
			Assignee: "ops", ForwardNote: "private", Timeline: []alerts.Event{{Kind: "note", Note: "private"}},
		}},
		People: []string{"tim"}, Teams: []string{"ops"}, Channels: []string{"phone"}, Timezone: "America/Chicago",
	}
	b, _ := json.Marshal(forGuest(s))
	out := string(b)
	for _, leak := range []string{"secret-ack", "secret-tim", "tokens", "ackedBy", "private", "\"tim\"", "\"ops\"", "phone"} {
		if strings.Contains(out, leak) {
			t.Errorf("guest alerts show %q: %s", leak, out)
		}
	}
	for _, keep := range []string{"disk-full", "mm02 at 91%", "warn", "firing", "America/Chicago"} {
		if !strings.Contains(out, keep) {
			t.Errorf("guest alerts lost %q: %s", keep, out)
		}
	}
}

// TestGuestRoutes checks the guard against every API route, as the token
// policy lists them: only guestRoutes get through for a guest.
func TestGuestRoutes(t *testing.T) {
	mux := http.NewServeMux()
	ok := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) }
	patterns := map[string]bool{}
	for p := range policy {
		patterns[p] = true
	}
	for p := range guestRoutes {
		patterns[p] = true
	}
	for p := range patterns {
		mux.HandleFunc(p, ok)
	}
	g := guard(mux, mux, nil)
	path := strings.NewReplacer("{name}", "x", "{id}", "x", "{app}", "x", "{event}", "x", "{entry}", "x", "{version}", "x", "{token}", "x", "{panel}", "x")
	for p := range patterns {
		method, route, _ := strings.Cut(p, " ")
		req := httptest.NewRequest(method, path.Replace(route), nil)
		for name, r := range map[string]*http.Request{
			"signed in": req.WithContext(context.WithValue(req.Context(), ctxKey{}, guestUser)),
			"public":    req.WithContext(context.WithValue(req.Context(), guestOnlyKey{}, true)),
		} {
			w := httptest.NewRecorder()
			g.ServeHTTP(w, r)
			if allowed := w.Code == 200; allowed != guestRoutes[p] {
				t.Errorf("guest (%s) %s: %d", name, p, w.Code)
			}
		}
	}
	// Viewers are limited to viewerRoutes; editors aren't limited.
	for p := range patterns {
		method, route, _ := strings.Cut(p, " ")
		req := httptest.NewRequest(method, path.Replace(route), nil)
		for role, want := range map[users.Role]bool{users.Viewer: viewerRoutes[p], users.Editor: true} {
			w := httptest.NewRecorder()
			g.ServeHTTP(w, req.WithContext(context.WithValue(req.Context(), ctxKey{}, users.User{Name: "u", Role: role})))
			if allowed := w.Code == 200; allowed != want {
				t.Errorf("%s %s: %d", role, p, w.Code)
			}
		}
	}
	for _, p := range []string{"GET /api/alerts", "GET /api/runbooks", "GET /api/investigations", "POST /api/agents/pause", "GET /api/maintenance", "GET /api/storage"} {
		if viewerRoutes[p] {
			t.Errorf("viewers may use %s", p)
		}
	}
}
