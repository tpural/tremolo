package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"

	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/live"
	"github.com/tpural/tremolo/internal/users"
)

// panelPaths are the reads a dashboard's panels make, by route, with the
// upstream endpoint and the only parameters passed on to it.
var panelPaths = map[string]struct {
	signal, target string
	params         []string
}{
	"metrics/query":       {users.Metrics, "/api/v1/query", []string{"query", "time"}},
	"metrics/query_range": {users.Metrics, "/api/v1/query_range", []string{"query", "start", "end", "step"}},
	"logs/query":          {users.Logs, "/select/logsql/query", []string{"query", "start", "end", "limit"}},
	"logs/hits":           {users.Logs, "/select/logsql/hits", []string{"query", "start", "end", "step"}},
}

// countriesRows is how many addresses a countries panel counts; its query
// adds a stats pipe with it, as the web app does.
const countriesRows = 2000

// panelRoutes serve dashboards' panels without letting the caller run a
// query of their own: GET /api/dashboards/{id}/{metrics,logs}/{name} runs a
// query only if it's one of the dashboard's panels' (or status checks')
// queries, filled in by the server from the dashboard's file with the
// variables the request names (var-NAME, quoted as everywhere) and its range
// (range, in seconds, for $__range). The query parameter only picks which.
// Limits and an assistant token's scope apply as on the raw routes. Guests
// use these instead of the raw routes, which they can't reach.
func panelRoutes(mux *http.ServeMux, opts Options) {
	for name, p := range panelPaths {
		base := opts.MetricsURL
		if p.signal == users.Logs {
			base = opts.LogsURL
		}
		if base == nil {
			continue
		}
		next := proxy(base, p.target, p.signal, opts)
		mux.HandleFunc("GET /api/dashboards/{id}/"+name, func(w http.ResponseWriter, r *http.Request) {
			d, ok := visibleDashboard(r, opts, r.PathValue("id"))
			if !ok {
				apiError(w, http.StatusNotFound, "no such dashboard")
				return
			}
			q := r.URL.Query()
			for _, v := range d.Variables {
				if len(q.Get("var-"+v.Name)) > 200 {
					apiError(w, http.StatusBadRequest, v.Name+" is too long")
					return
				}
			}
			secs, err := strconv.ParseInt(q.Get("range"), 10, 64)
			if err != nil || secs <= 0 || secs > int64(10*365*24*3600) {
				apiError(w, http.StatusBadRequest, "range must be a number of seconds")
				return
			}
			allowed := panelQueries(d, p.signal, func(name string) string { return q.Get("var-" + name) }, secs)
			if !allowed[q.Get("query")] {
				apiError(w, http.StatusForbidden, "that isn't the query of one of this dashboard's panels")
				return
			}
			out := url.Values{}
			for _, k := range p.params {
				if v, ok := q[k]; ok {
					out[k] = v
				}
			}
			r = r.Clone(r.Context())
			r.URL.RawQuery = out.Encode()
			next.ServeHTTP(w, r)
		})
	}
}

// panelQueries are the queries of signal that d's panels and status checks
// run, filled in with the variables' values and the range, as the web app
// fills them in.
func panelQueries(d dashboard.Dashboard, signal string, value func(string) string, rangeSecs int64) map[string]bool {
	fill := func(q string) string {
		q, _ = dashboard.Substitute(q, map[string]string{"__range": strconv.FormatInt(rangeSecs, 10) + "s"})
		q, _ = d.Fill(q, value)
		return q
	}
	out := map[string]bool{}
	logs := signal == users.Logs
	for p := range d.AllPanels() {
		switch {
		case p.Type == "status":
			for _, c := range p.Checks {
				if (c.Source == "logs") == logs {
					out[fill(c.Query)] = true
				}
			}
		case slices.Contains([]string{"timeseries", "stat", "table"}, p.Type):
			if (p.Source == "logs") == logs {
				out[fill(p.Query)] = true
			}
		case !logs:
		case slices.Contains([]string{"logs", "terminal", "graph"}, p.Type):
			out[fill(p.Query)] = true
		case p.Type == "countries":
			out[fill(p.Query)+" | stats by ("+p.Field+") count() hits | sort by (hits desc) | limit "+strconv.Itoa(countriesRows)] = true
		}
	}
	return out
}

// visibleDashboard is a dashboard r may see: any, but guests not hidden ones,
// which are parts of pages guests don't have (such as a host's).
func visibleDashboard(r *http.Request, opts Options, id string) (dashboard.Dashboard, bool) {
	d, ok := opts.Dashboards.Get(id)
	if !ok || d.Hidden && isGuest(r) {
		return dashboard.Dashboard{}, false
	}
	return d, true
}

// capTail holds a raw log tail to the live streams' limits, and ends it when
// tremolo shuts down.
func capTail(opts Options, hub *live.Hub, next http.Handler) http.Handler {
	if hub == nil {
		return next
	}
	lim := opts.Live.withDefaults()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		release, err := hub.Hold(liveQuotas(lim, r)...)
		var busy live.BusyError
		switch {
		case errors.As(err, &busy):
			w.Header().Set("Retry-After", "30")
			apiError(w, http.StatusTooManyRequests, busy.Reason)
			return
		case err != nil:
			apiError(w, http.StatusServiceUnavailable, err.Error())
			return
		}
		defer release()
		if opts.Done != nil {
			ctx, cancel := context.WithCancel(r.Context())
			defer cancel()
			go func() {
				select {
				case <-opts.Done:
					cancel()
				case <-ctx.Done():
				}
			}()
			r = r.WithContext(ctx)
		}
		next.ServeHTTP(w, r)
	})
}
