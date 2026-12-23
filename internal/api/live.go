package api

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/live"
	"github.com/tpural/tremolo/internal/users"
)

// LiveLimits bound live panels' streams: the hub's limits, and how many one
// user or token, all guests together and one guest's address may have open.
// Zero values take DefaultLiveLimits'.
type LiveLimits struct {
	live.Limits
	PerUser      int
	Guests       int
	PerGuestAddr int
}

// DefaultLiveLimits let a person keep a few tabs open, and keep guests, who
// can be anyone on the internet, to a share of the whole.
var DefaultLiveLimits = LiveLimits{Limits: live.DefaultLimits, PerUser: 4, Guests: 16, PerGuestAddr: 2}

func (l LiveLimits) withDefaults() LiveLimits {
	d := DefaultLiveLimits
	if l.PerUser <= 0 {
		l.PerUser = d.PerUser
	}
	if l.Guests <= 0 {
		l.Guests = d.Guests
	}
	if l.PerGuestAddr <= 0 {
		l.PerGuestAddr = d.PerGuestAddr
	}
	return l
}

// newLive starts the hub that live panels share; nil without log storage.
func newLive(opts Options) *live.Hub {
	if opts.LogsURL == nil {
		return nil
	}
	h := live.New(opts.LogsURL, opts.Transport, opts.Live.Limits, opts.Log)
	if opts.Done != nil {
		go func() {
			<-opts.Done
			h.Close()
		}()
	}
	return h
}

// liveRoutes serves live panels as server-sent events. As with summaries,
// the query comes from the dashboard's file, never from the request: the
// browser names a dashboard and a panel, and fills in the dashboard's
// variables, quoted. An assistant token's scope narrows it as it does every
// log query.
func liveRoutes(mux *http.ServeMux, opts Options, hub *live.Hub) {
	lim := opts.Live.withDefaults()
	mux.HandleFunc("GET /api/dashboards/{id}/live/{panel}", func(w http.ResponseWriter, r *http.Request) {
		if hub == nil {
			apiError(w, http.StatusNotFound, "live panels need log storage")
			return
		}
		d, ok := visibleDashboard(r, opts, r.PathValue("id"))
		p, found := d.LivePanel(r.PathValue("panel"))
		if !ok || !found {
			apiError(w, http.StatusNotFound, "no such live panel")
			return
		}
		q := r.URL.Query()
		for _, v := range d.Variables {
			if len(q.Get("var-"+v.Name)) > 200 {
				apiError(w, http.StatusBadRequest, v.Name+" is too long")
				return
			}
		}
		window := p.Live.WindowFor()
		if mr := limitsFor(opts, r).MaxRange; mr > 0 && window > mr {
			window = mr
		}
		filled, _ := dashboard.Substitute(p.Query, map[string]string{"__range": strconv.FormatInt(int64(window/time.Second), 10) + "s"})
		query, missing := d.Fill(filled, func(name string) string { return q.Get("var-" + name) })
		if len(missing) > 0 {
			apiError(w, http.StatusBadRequest, "pick a "+missing[0]+" first")
			return
		}
		scoped := url.Values{}
		restrict(r.Context(), users.Logs, scoped)
		if scope(r) != nil {
			auditRead(opts, r, users.Logs, query)
		}
		l := p.Live
		sub, err := hub.Subscribe(live.Source{
			Query: query, Extra: scoped.Get("extra_filters"), Window: window, Idle: l.IdleFor(),
			Key: l.Key, Type: l.Type, Start: l.Start, End: l.End, Fields: p.LiveFieldNames(),
		}, liveQuotas(lim, r)...)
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
		hub.Serve(w, r, sub)
	})
}

// liveQuotas are the counts a stream for r is held to.
func liveQuotas(lim LiveLimits, r *http.Request) []live.Quota {
	if isGuest(r) {
		addr := client(r).Address
		if host, _, err := net.SplitHostPort(addr); err == nil {
			addr = host
		}
		return []live.Quota{
			{Key: "guests", Max: lim.Guests, Busy: "too many guests are watching live panels; try again later"},
			{Key: "guest:" + addr, Max: lim.PerGuestAddr, Busy: fmt.Sprintf("guests may watch %d live panels at once; close one first", lim.PerGuestAddr)},
		}
	}
	key := "user:" + who(r)
	if t, ok := token(r); ok {
		key = "token:" + t.ID
	}
	return []live.Quota{{Key: key, Max: lim.PerUser, Busy: fmt.Sprintf("you have %d live panels open; close one first", lim.PerUser)}}
}
