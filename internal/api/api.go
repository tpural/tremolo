// Package api serves tremolo's HTTP API and its web UI.
package api

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/tpural/tremolo/internal/agents"
	"github.com/tpural/tremolo/internal/alerts"
	"github.com/tpural/tremolo/internal/calendar"
	"github.com/tpural/tremolo/internal/coverage"
	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/frontend"
	"github.com/tpural/tremolo/internal/heartbeat"
	"github.com/tpural/tremolo/internal/hosts"
	mcpserver "github.com/tpural/tremolo/internal/mcp"
	"github.com/tpural/tremolo/internal/runbooks"
	"github.com/tpural/tremolo/internal/state"
	"github.com/tpural/tremolo/internal/storage"
	"github.com/tpural/tremolo/internal/summary"
	"github.com/tpural/tremolo/internal/users"
)

// Options configures the API.
type Options struct {
	// MetricsURL is VictoriaMetrics (or any Prometheus-compatible query API).
	MetricsURL *url.URL
	// LogsURL is VictoriaLogs.
	LogsURL *url.URL
	// TracesURL is VictoriaTraces; nil when trace storage is off.
	TracesURL *url.URL
	Hosts     *hosts.Lister
	// HostHistory reads hosts' past states; nil turns host power history off.
	HostHistory *hosts.History
	// Alerts runs alert rules; nil turns the alerts API off.
	Alerts *alerts.Engine
	// Storage samples how full the stores are; nil turns the storage page off.
	Storage *storage.Sampler
	// Heartbeat is shown with the alerts; nil when there is none.
	Heartbeat *heartbeat.Heartbeat
	// Runbooks are notes on handling alerts; nil turns them off.
	Runbooks *runbooks.Store
	// Maintenance sets hosts' maintenance windows; nil turns it off.
	Maintenance *hosts.Maintenance
	// Calendar is on-call schedules and maintenance periods; nil turns them off.
	Calendar   *calendar.Calendar
	Dashboards *dashboard.Store
	// Users are the accounts that sign in; nil lets everyone in as an admin.
	Users *users.Directory
	// GuestPassword is the password guests share for a read-only view; empty
	// turns guests off. See GuestOnly for the public listener.
	GuestPassword string
	// DB keeps the audit log; nil keeps none.
	DB *state.DB
	// UI is the built web app; index.html is served for unknown paths.
	UI        fs.FS
	Transport http.RoundTripper
	Version   string
	Log       *slog.Logger
	// Frontend reads browser apps' data; nil leaves the Frontend tab out.
	Frontend *frontend.Source
	// Agents is investigations and the agents' rails; nil turns them off.
	Agents *agents.Service
	// Coverage finds gaps in what tremolo observes, for agents; nil turns it off.
	Coverage *coverage.Source
	// Summaries writes summary panels' notes; nil turns them off.
	Summaries *summary.Service
	// Countries finds addresses' countries; nil turns country panels off.
	Countries Countries
	// Limits apply to every query; AssistantLimits to assistant tokens'.
	// Zero values take DefaultLimits and AssistantLimits.
	Limits          Limits
	AssistantLimits Limits
	// Live bounds live panels' streams; zero values take DefaultLiveLimits.
	Live LiveLimits
	// Done, when closed, ends every live stream, so shutting down needn't
	// wait for browsers to leave. Nil never ends them.
	Done <-chan struct{}
}

// metricsPaths and logsPaths are the only upstream endpoints reachable, all read-only.
var (
	metricsPaths = map[string]string{
		"query":       "/api/v1/query",
		"query_range": "/api/v1/query_range",
		"labels":      "/api/v1/labels",
		"series":      "/api/v1/series",
	}
	logsPaths = map[string]string{
		"query":        "/select/logsql/query",
		"tail":         "/select/logsql/tail",
		"hits":         "/select/logsql/hits",
		"field_names":  "/select/logsql/field_names",
		"field_values": "/select/logsql/field_values",
	}
	// Spans are rows to VictoriaTraces' LogsQL endpoints, for counts and stats; whole
	// traces come from its Jaeger API.
	tracesPaths = map[string]string{
		"services":     "/select/jaeger/api/services",
		"search":       "/select/jaeger/api/traces",
		"query":        "/select/logsql/query",
		"hits":         "/select/logsql/hits",
		"field_names":  "/select/logsql/field_names",
		"field_values": "/select/logsql/field_values",
	}
	traceID = regexp.MustCompile(`^[0-9a-fA-F]{1,32}$`)
)

// New returns the HTTP handler.
func New(opts Options) http.Handler {
	if opts.Limits == (Limits{}) {
		opts.Limits = DefaultLimits
	}
	if opts.AssistantLimits == (Limits{}) {
		opts.AssistantLimits = AssistantLimits
	}
	mux := http.NewServeMux()
	if opts.Users != nil {
		userRoutes(mux, opts)
		guestLogin(mux, opts)
	}
	for name, p := range metricsPaths {
		mux.Handle("GET /api/metrics/"+name, proxy(opts.MetricsURL, p, users.Metrics, opts))
	}
	mux.HandleFunc("GET /api/metrics/label/{name}/values", func(w http.ResponseWriter, r *http.Request) {
		proxy(opts.MetricsURL, "/api/v1/label/"+url.PathEscape(r.PathValue("name"))+"/values", users.Metrics, opts).ServeHTTP(w, r)
	})
	hub := newLive(opts)
	for name, p := range logsPaths {
		h := proxy(opts.LogsURL, p, users.Logs, opts)
		if name == "tail" {
			h = capTail(opts, hub, h)
		}
		mux.Handle("GET /api/logs/"+name, h)
	}
	panelRoutes(mux, opts)
	if opts.TracesURL != nil {
		for name, p := range tracesPaths {
			h := proxy(opts.TracesURL, p, users.Traces, opts)
			if strings.HasPrefix(p, "/select/jaeger/") {
				h = wholeTraces(h)
			}
			mux.Handle("GET /api/traces/"+name, h)
		}
		mux.Handle("GET /api/traces/services/{name}/operations", wholeTraces(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			proxy(opts.TracesURL, "/select/jaeger/api/services/"+url.PathEscape(r.PathValue("name"))+"/operations", users.Traces, opts).ServeHTTP(w, r)
		})))
		mux.HandleFunc("GET /api/traces/trace/{id}", func(w http.ResponseWriter, r *http.Request) {
			id := strings.ToLower(r.PathValue("id"))
			if !traceID.MatchString(id) {
				apiError(w, http.StatusBadRequest, "a trace id is up to 32 hex digits")
				return
			}
			if s := scope(r); s != nil && !s.All(users.Traces) && !traceInScope(r.Context(), opts, s, id) {
				apiError(w, http.StatusNotFound, "trace not found")
				return
			}
			proxy(opts.TracesURL, "/select/jaeger/api/traces/"+id, users.Traces, opts).ServeHTTP(w, r)
		})
	} else {
		mux.HandleFunc("GET /api/traces/", func(w http.ResponseWriter, _ *http.Request) {
			apiError(w, http.StatusNotFound, "trace storage is not enabled")
		})
	}
	geoRoutes(mux, opts)
	summaryRoutes(mux, opts)
	liveRoutes(mux, opts, hub)
	if opts.Frontend != nil {
		frontendRoutes(mux, opts)
	}
	if opts.Agents != nil {
		agentRoutes(mux, opts)
	}
	mux.HandleFunc("GET /api/hosts", func(w http.ResponseWriter, r *http.Request) {
		list, err := opts.Hosts.List(r.Context())
		if err != nil {
			opts.Log.Warn("list hosts", "err", err)
			apiError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, list)
	})
	if hh := opts.HostHistory; hh != nil {
		// A host's states over the last days, and how its wakes went.
		mux.HandleFunc("GET /api/hosts/{name}/power", func(w http.ResponseWriter, r *http.Request) {
			days, err := strconv.Atoi(cmp.Or(r.URL.Query().Get("days"), "7"))
			if err != nil || days < 1 || days > 31 {
				apiError(w, http.StatusBadRequest, "days must be 1 to 31")
				return
			}
			to := time.Now()
			p, err := hh.Power(r.Context(), r.PathValue("name"), to.AddDate(0, 0, -days), to)
			if err != nil {
				apiError(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, p)
		})
	}
	mux.HandleFunc("GET /api/hosts/{name}/pods", func(w http.ResponseWriter, r *http.Request) {
		pods, err := opts.Hosts.Pods(r.Context(), r.PathValue("name"))
		switch {
		case errors.Is(err, hosts.ErrNoCluster):
			apiError(w, http.StatusServiceUnavailable, err.Error())
		case err != nil:
			opts.Log.Warn("list pods", "err", err)
			apiError(w, http.StatusBadGateway, err.Error())
		default:
			writeJSON(w, pods)
		}
	})
	if m := opts.Maintenance; m != nil {
		mux.HandleFunc("PUT /api/hosts/{name}/maintenance", need(users.Editor, func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Until time.Time `json:"until"`
				Note  string    `json:"note"`
			}
			name := r.PathValue("name")
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
				apiError(w, http.StatusBadRequest, "body must be JSON: "+err.Error())
				return
			}
			if name == "" || len(name) > 253 || len(body.Note) > 500 {
				apiError(w, http.StatusBadRequest, "host name or note too long")
				return
			}
			switch err := m.Set(r.Context(), name, body.Until, body.Note, who(r)); {
			case errors.Is(err, hosts.ErrPast):
				apiError(w, http.StatusBadRequest, err.Error())
			case err != nil:
				opts.Log.Error("set maintenance", "err", err)
				apiError(w, http.StatusInternalServerError, err.Error())
			default:
				opts.Log.Info("maintenance set", "host", name, "until", body.Until, "note", body.Note, "by", who(r))
				audit(opts, r, "", "set maintenance", name, untilNote(body.Until, body.Note))
				w.WriteHeader(http.StatusNoContent)
			}
		}))
		mux.HandleFunc("DELETE /api/hosts/{name}/maintenance", need(users.Editor, func(w http.ResponseWriter, r *http.Request) {
			if err := m.Clear(r.Context(), r.PathValue("name")); errors.Is(err, calendar.ErrRepeats) {
				apiError(w, http.StatusConflict, err.Error())
				return
			} else if err != nil {
				opts.Log.Error("clear maintenance", "err", err)
				apiError(w, http.StatusInternalServerError, err.Error())
				return
			}
			opts.Log.Info("maintenance cleared", "host", r.PathValue("name"), "by", who(r))
			audit(opts, r, "", "ended maintenance", r.PathValue("name"), "")
			w.WriteHeader(http.StatusNoContent)
		}))
	}
	if e := opts.Alerts; e != nil {
		mux.HandleFunc("GET /api/alerts", func(w http.ResponseWriter, r *http.Request) {
			out := struct {
				alerts.Snapshot
				Heartbeat *heartbeat.Status `json:"heartbeat,omitempty"`
				// Runbooks is each rule's runbook ids.
				Runbooks map[string][]string `json:"runbooks,omitempty"`
			}{Snapshot: e.Snapshot()}
			if opts.Runbooks != nil {
				out.Runbooks = opts.Runbooks.ByRule()
			}
			if isGuest(r) {
				out.Snapshot = forGuest(out.Snapshot)
				writeJSON(w, out)
				return
			}
			if opts.Heartbeat != nil {
				st := opts.Heartbeat.Status()
				out.Heartbeat = &st
			}
			writeJSON(w, out)
		})
		mux.HandleFunc("POST /api/alerts/silences", need(users.Editor, func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Rule  string    `json:"rule"`
				Key   string    `json:"key"`
				Until time.Time `json:"until"`
				Note  string    `json:"note"`
			}
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
				apiError(w, http.StatusBadRequest, "body must be JSON: "+err.Error())
				return
			}
			si, err := e.Silence(r.Context(), body.Rule, body.Key, body.Until, body.Note, who(r))
			switch {
			case errors.Is(err, alerts.ErrNoRule):
				apiError(w, http.StatusNotFound, err.Error())
			case err != nil:
				apiError(w, http.StatusBadRequest, err.Error())
			default:
				opts.Log.Info("silenced", "rule", si.Rule, "key", si.Key, "until", si.Until, "note", si.Note, "by", si.By)
				audit(opts, r, "", "silenced", strings.TrimSuffix(si.Rule+"/"+si.Key, "/"), untilNote(si.Until, si.Note))
				writeJSON(w, si)
			}
		}))
		mux.HandleFunc("DELETE /api/alerts/silences/{id}", need(users.Editor, func(w http.ResponseWriter, r *http.Request) {
			if err := e.Unsilence(r.Context(), r.PathValue("id"), who(r)); err != nil {
				apiError(w, http.StatusInternalServerError, err.Error())
				return
			}
			audit(opts, r, "", "ended a silence", r.PathValue("id"), "")
			w.WriteHeader(http.StatusNoContent)
		}))
		alertRoutes(mux, e, opts)
		mux.HandleFunc("POST /api/alerts/rules/{name}/test", need(users.Editor, func(w http.ResponseWriter, r *http.Request) {
			run, err := e.Test(r.Context(), r.PathValue("name"))
			if errors.Is(err, alerts.ErrNoRule) {
				apiError(w, http.StatusNotFound, err.Error())
				return
			}
			writeJSON(w, run)
		}))
	}
	if opts.Runbooks != nil {
		runbookRoutes(mux, opts.Runbooks, opts.Alerts, opts)
	}
	if c := opts.Calendar; c != nil {
		calendarRoutes(mux, c, opts)
	}
	if s := opts.Storage; s != nil {
		storageRoutes(mux, s, opts)
	}
	mux.HandleFunc("GET /api/dashboards", func(w http.ResponseWriter, _ *http.Request) {
		type summary struct {
			ID          string `json:"id"`
			Title       string `json:"title"`
			Description string `json:"description,omitempty"`
			Group       string `json:"group,omitempty"`
			Range       string `json:"range,omitempty"`
		}
		list := []summary{}
		for _, d := range opts.Dashboards.List() {
			if d.Hidden {
				continue
			}
			list = append(list, summary{d.ID, d.Title, d.Description, d.Group, d.Range})
		}
		writeJSON(w, list)
	})
	mux.HandleFunc("GET /api/dashboards/{id}", func(w http.ResponseWriter, r *http.Request) {
		d, ok := visibleDashboard(r, opts, r.PathValue("id"))
		if !ok {
			apiError(w, http.StatusNotFound, "no such dashboard")
			return
		}
		writeJSON(w, d)
	})
	mux.HandleFunc("GET /api/version", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{
			"version": opts.Version, "traces": opts.TracesURL != nil, "alerts": opts.Alerts != nil, "agents": opts.Agents != nil,
			// guest: the guest sign-in is on; guestOnly: it's the only sign-in here.
			"guest": opts.Users != nil && opts.GuestPassword != "", "guestOnly": guestOnly(r),
		})
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.Handle("GET /", spa(opts.UI))
	if opts.Users == nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, users.User{Name: "anonymous", Role: users.Admin})))
		})
	}
	root := authenticate(opts.Users, opts.GuestPassword, guard(mux, mux, opts.Agents))
	// MCP tools call the API above as the caller, so every check applies to them.
	m := mcpserver.New(root, opts.Version)
	for _, method := range []string{"POST", "GET", "DELETE"} {
		mux.Handle(method+" /mcp", m)
	}
	return root
}

// untilNote describes a window: when it ends, and why.
func untilNote(until time.Time, note string) string {
	out := "until it's cleared"
	if !until.IsZero() {
		out = "until " + until.UTC().Format(time.RFC3339)
	}
	if note != "" {
		out += ": " + note
	}
	return out
}

func who(r *http.Request) string {
	u, _ := current(r)
	return u.Name
}

func proxy(base *url.URL, target, signal string, opts Options) http.Handler {
	return limited(opts, signal, target, &running, &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			// target may hold escaped segments, e.g. a label name with a slash.
			raw := strings.TrimRight(base.Path, "/") + target
			p, err := url.PathUnescape(raw)
			if err != nil {
				p = raw
			}
			pr.Out.URL = &url.URL{
				Scheme:   base.Scheme,
				Host:     base.Host,
				Path:     p,
				RawPath:  raw,
				RawQuery: restricted(pr.In, signal),
			}
			pr.Out.Host = ""
			// Only pass what a query needs: no cookies or credentials from the browser.
			pr.Out.Header = http.Header{}
			if a := pr.In.Header.Get("Accept"); a != "" {
				pr.Out.Header.Set("Accept", a)
			}
		},
		Transport:     opts.Transport,
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if why, ok := timedOut(r, err); ok {
				apiError(w, http.StatusGatewayTimeout, why)
				return
			}
			if errors.Is(err, context.Canceled) {
				return
			}
			opts.Log.Warn("upstream", "path", r.URL.Path, "err", err)
			apiError(w, http.StatusBadGateway, "upstream unavailable")
		},
	})
}

// running counts queries in flight, by who's asking.
var running slots

// spa serves the web app's files, and index.html for any other path so the
// app's own router can handle it. Hashed assets are cached for a long time.
func spa(ui fs.FS) http.Handler {
	files := http.FileServerFS(ui)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if strings.HasPrefix(name, "api/") {
			apiError(w, http.StatusNotFound, "not found")
			return
		}
		if name != "" {
			if st, err := fs.Stat(ui, name); err == nil && !st.IsDir() {
				if strings.HasPrefix(name, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, ui, "index.html")
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func apiError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": msg, "status": code})
}
