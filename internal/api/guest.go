package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/tpural/tremolo/internal/alerts"
	"github.com/tpural/tremolo/internal/users"
)

// GuestCookie holds a guest's sign-in.
const GuestCookie = "tremolo_guest"

// guestUser is who a guest is signed in as.
var guestUser = users.User{Name: "guest", DisplayName: "Guest", Role: users.Guest}

// guestRoutes is all a guest may use: a read-only view of hosts, logs,
// traces, agent runs, alerts, investigations, runbooks and dashboards. A route
// missing from it is refused, so new routes stay closed to guests until listed.
var guestRoutes = map[string]bool{
	"GET /":                 true,
	"GET /healthz":          true,
	"GET /api/version":      true,
	"POST /api/guest/login": true,
	"POST /api/logout":      true,
	"GET /api/me":           true,

	"GET /api/hosts":              true,
	"GET /api/hosts/{name}/power": true,
	"GET /api/hosts/{name}/pods":  true,
	"GET /api/alerts":             true,
	"GET /api/dashboards":         true,
	"GET /api/dashboards/{id}":    true,

	"GET /api/investigations":         true,
	"GET /api/investigations/{id}":    true,
	"GET /api/runbooks":               true,
	"GET /api/runbooks/{id}":          true,
	"GET /api/runbooks/{id}/markdown": true,
	"GET /api/runbooks/{id}/versions": true,
	"GET /api/runbooks/proposals":     true,

	"GET /api/dashboards/{id}/summary/{panel}":   true, // only editors start one
	"GET /api/dashboards/{id}/live/{panel}":      true, // the panel's own query; streams are capped
	"POST /api/geo":                              true, // reads only: which countries addresses are in
	"GET /api/metrics/label/{name}/values":       true,
	"GET /api/traces/services/{name}/operations": true,
	"GET /api/traces/trace/{id}":                 true,
}

// viewerRoutes is all the viewer role may use: the Observe pages (hosts, logs,
// traces, frontend, agent runs) and dashboards, plus their own profile and
// tokens. Alerts, investigations, runbooks, maintenance and settings are for
// editors and admins. A route missing from it is refused.
var viewerRoutes = map[string]bool{
	"GET /":                 true,
	"GET /healthz":          true,
	"GET /api/version":      true,
	"GET /api/setup":        true,
	"POST /api/login":       true,
	"POST /api/guest/login": true,
	"POST /api/logout":      true,

	"GET /api/me":                  true,
	"PUT /api/me":                  true,
	"POST /api/me/password":        true,
	"GET /api/me/sessions":         true,
	"DELETE /api/me/sessions/{id}": true,
	"GET /api/me/tokens":           true,
	"POST /api/me/tokens":          true,
	"DELETE /api/me/tokens/{id}":   true,
	"POST /mcp":                    true, // each tool's call is checked on its own
	"GET /mcp":                     true,
	"DELETE /mcp":                  true,

	"GET /api/hosts":                             true,
	"GET /api/hosts/{name}/power":                true,
	"GET /api/hosts/{name}/pods":                 true,
	"GET /api/dashboards":                        true,
	"GET /api/dashboards/{id}":                   true,
	"GET /api/frontend":                          true,
	"GET /api/frontend/{app}":                    true,
	"GET /api/dashboards/{id}/summary/{panel}":   true, // only editors start one
	"GET /api/dashboards/{id}/live/{panel}":      true, // the panel's own query; streams are capped
	"POST /api/geo":                              true, // reads only: which countries addresses are in
	"GET /api/metrics/label/{name}/values":       true,
	"GET /api/traces/services/{name}/operations": true,
	"GET /api/traces/trace/{id}":                 true,
}

func init() {
	for name := range metricsPaths {
		guestRoutes["GET /api/metrics/"+name] = true
		viewerRoutes["GET /api/metrics/"+name] = true
	}
	for name := range logsPaths {
		guestRoutes["GET /api/logs/"+name] = true
		viewerRoutes["GET /api/logs/"+name] = true
	}
	for name := range tracesPaths {
		guestRoutes["GET /api/traces/"+name] = true
		viewerRoutes["GET /api/traces/"+name] = true
	}
}

type guestOnlyKey struct{}

// guestOnly reports whether r came in on the guest listener.
func guestOnly(r *http.Request) bool {
	v, _ := r.Context().Value(guestOnlyKey{}).(bool)
	return v
}

// isGuest reports whether r is limited to guestRoutes: it came in on the
// guest listener, or is signed in as a guest.
func isGuest(r *http.Request) bool {
	u, ok := current(r)
	return guestOnly(r) || ok && u.Role == users.Guest
}

// routesFor is the only routes r may use, by who's asking; nil when its role
// isn't limited to a list (editors and admins, or nobody signed in yet).
func routesFor(r *http.Request) (map[string]bool, string) {
	if isGuest(r) {
		return guestRoutes, "guests can't see this"
	}
	if u, ok := current(r); ok && u.Role == users.Viewer {
		return viewerRoutes, "this needs the editor role"
	}
	return nil, ""
}

// GuestOnly serves h to the public guest listener. Requests there can only be
// guests: API tokens and every cookie but a guest's are dropped, so no
// account's sign-in works through it, and only guestRoutes are reachable.
func GuestOnly(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = r.Clone(context.WithValue(r.Context(), guestOnlyKey{}, true))
		r.Header.Del("Authorization")
		cookies := r.Cookies()
		r.Header.Del("Cookie")
		for _, c := range cookies {
			if c.Name == GuestCookie {
				r.AddCookie(c)
			}
		}
		h.ServeHTTP(w, r)
	})
}

// guestKey signs guest cookies. It comes from the password, so changing the
// password signs every guest out.
func guestKey(password string) []byte {
	k := sha256.Sum256([]byte("tremolo guest v1\x00" + password))
	return k[:]
}

func guestMAC(password, expires string) []byte {
	m := hmac.New(sha256.New, guestKey(password))
	m.Write([]byte(expires))
	return m.Sum(nil)
}

// guestCookieValue is a guest sign-in lasting until expires.
func guestCookieValue(password string, expires time.Time) string {
	e := strconv.FormatInt(expires.Unix(), 10)
	return e + "." + hex.EncodeToString(guestMAC(password, e))
}

// validGuest reports whether v is a guest sign-in, for password, that hasn't expired.
func validGuest(password, v string, now time.Time) bool {
	if password == "" {
		return false
	}
	e, sig, ok := strings.Cut(v, ".")
	if !ok {
		return false
	}
	n, err := strconv.ParseInt(e, 10, 64)
	if err != nil || now.Unix() >= n {
		return false
	}
	got, err := hex.DecodeString(sig)
	return err == nil && hmac.Equal(got, guestMAC(password, e))
}

// guestFailures limits wrong guest passwords across everyone, since anyone
// on the internet can try: guestMaxFailures a minute, then a minute's wait.
type guestFailures struct {
	mu    sync.Mutex
	times []time.Time
}

const guestMaxFailures = 10

func (g *guestFailures) locked(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	keep := g.times[:0]
	for _, t := range g.times {
		if now.Sub(t) < time.Minute {
			keep = append(keep, t)
		}
	}
	g.times = keep
	return len(g.times) >= guestMaxFailures
}

func (g *guestFailures) fail(now time.Time) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.times = append(g.times, now)
}

// guestLogin adds the shared guest sign-in.
func guestLogin(mux *http.ServeMux, opts Options) {
	fails := &guestFailures{}
	mux.HandleFunc("POST /api/guest/login", func(w http.ResponseWriter, r *http.Request) {
		pw := opts.GuestPassword
		if pw == "" {
			apiError(w, http.StatusNotFound, "guest access is off")
			return
		}
		var body struct{ Password string }
		if !decodeBody(w, r, &body) {
			return
		}
		now := time.Now()
		if fails.locked(now) {
			apiError(w, http.StatusTooManyRequests, users.ErrLocked.Error())
			return
		}
		got, want := sha256.Sum256([]byte(body.Password)), sha256.Sum256([]byte(pw))
		if !hmac.Equal(got[:], want[:]) {
			fails.fail(now)
			addr := client(r).Address
			opts.Log.Warn("guest sign-in failed", "remote", addr)
			audit(opts, r, "guest", "sign-in failed", "", addr)
			apiError(w, http.StatusUnauthorized, "wrong password")
			return
		}
		expires := now.Add(users.SessionLength)
		http.SetCookie(w, &http.Cookie{ //nolint:gosec // Secure follows the request's scheme
			Name: GuestCookie, Value: guestCookieValue(pw, expires), Path: "/", HttpOnly: true, Secure: secure(r),
			SameSite: http.SameSiteLaxMode, Expires: expires,
		})
		addr := client(r).Address
		opts.Log.Info("guest signed in", "remote", addr)
		audit(opts, r, "guest", "signed in", "", addr)
		writeJSON(w, newMe(opts, r, guestUser))
	})
}

// forGuest is the alerts with only what a guest may see: what's firing and
// how bad, not who was told or how to acknowledge it. Fields are copied one by
// one, so new ones stay hidden until added here.
func forGuest(s alerts.Snapshot) alerts.Snapshot {
	out := alerts.Snapshot{
		Alerts: make([]alerts.Alert, 0, len(s.Alerts)), Rules: []*alerts.RuleStatus{}, Silences: []alerts.Silence{},
		Channels: []string{}, Escalations: []string{}, People: []string{}, Teams: []string{},
		Deliveries: map[string]alerts.Delivery{}, Timezone: s.Timezone,
	}
	for _, a := range s.Alerts {
		out.Alerts = append(out.Alerts, alerts.Alert{
			ID: a.ID, Rule: a.Rule, Key: a.Key, Summary: a.Summary, Severity: a.Severity, Labels: a.Labels,
			State: a.State, Since: a.Since, FiringSince: a.FiringSince, Acked: a.Acked,
			Silenced: a.Silenced, Maintenance: a.Maintenance,
		})
	}
	return out
}
