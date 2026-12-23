package api

import (
	"net/http"
	"strconv"
	"time"

	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/summary"
	"github.com/tpural/tremolo/internal/users"
)

// summaryRoutes serves summary panels. The query and prompt come from the
// dashboard's file, never from the request, so nobody can send the model
// something else; only editors start it, since that can wake a GPU.
func summaryRoutes(mux *http.ServeMux, opts Options) {
	mux.HandleFunc("GET /api/dashboards/{id}/summary/{panel}", func(w http.ResponseWriter, r *http.Request) {
		if opts.Summaries == nil {
			apiError(w, http.StatusNotFound, "no AI model is set up; see --llm-url")
			return
		}
		d, ok := visibleDashboard(r, opts, r.PathValue("id"))
		p, found := d.Summary(r.PathValue("panel"))
		if !ok || !found {
			apiError(w, http.StatusNotFound, "no such summary")
			return
		}
		q := r.URL.Query()
		secs, err := strconv.ParseInt(q.Get("range"), 10, 64)
		span := time.Duration(secs) * time.Second
		if err != nil || secs <= 0 || secs > int64(10*365*24*3600) || opts.Limits.MaxRange > 0 && span > opts.Limits.MaxRange {
			apiError(w, http.StatusBadRequest, "range must be a number of seconds within the query limit")
			return
		}
		for _, v := range d.Variables {
			if len(q.Get("var-"+v.Name)) > 200 {
				apiError(w, http.StatusBadRequest, v.Name+" is too long")
				return
			}
		}
		filled, _ := dashboard.Substitute(p.Query, map[string]string{"__range": q.Get("range") + "s"})
		query, missing := d.Fill(filled, func(name string) string { return q.Get("var-" + name) })
		if len(missing) > 0 {
			apiError(w, http.StatusBadRequest, "pick a "+missing[0]+" first")
			return
		}
		now := time.Now()
		out, err := opts.Summaries.Get(r.Context(), summary.Ask{
			// By the filled-in query, so variables it doesn't use share one note.
			Key: d.ID + "/" + p.Title + "/" + strconv.FormatInt(secs, 10) + "/" + query, Query: query, Prompt: p.Prompt,
			Start: now.Add(-span), End: now, Write: mayStart(r, opts),
		})
		if err != nil {
			opts.Log.Warn("summary", "dashboard", d.ID, "err", err)
			apiError(w, http.StatusBadGateway, "couldn't read the logs")
			return
		}
		writeJSON(w, out)
	})
}

func mayStart(r *http.Request, opts Options) bool {
	if opts.Users == nil {
		return true
	}
	u, ok := current(r)
	return ok && !isGuest(r) && u.Role.Can(users.Editor)
}
