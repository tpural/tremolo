package live

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// Serve writes s to w as server-sent events until the browser goes, the hub
// ends it, or its lifetime is up, then closes it. Events:
//
//   - snapshot: everything, first and after the feed reads its window
//   - update: connections that changed or went, and new lines
//   - status: the feed's state (connecting, live, polling, reconnecting)
//   - bye: the stream is over, and why; "renew" means open it again now
func (h *Hub) Serve(w http.ResponseWriter, r *http.Request, s *Sub) {
	defer s.Close()
	rc := http.NewResponseController(w)
	hd := w.Header()
	hd.Set("Content-Type", "text/event-stream; charset=utf-8")
	hd.Set("Cache-Control", "no-cache, no-store, no-transform")
	hd.Set("X-Accel-Buffering", "no")
	hd.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)

	write := func(b []byte) bool {
		if err := rc.SetWriteDeadline(time.Now().Add(h.lim.WriteTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
			return false
		}
		if _, err := w.Write(b); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	// Browsers wait this long before opening a stream again on their own.
	if !write([]byte("retry: 5000\n\n")) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), h.lim.Lifetime)
	defer cancel()
	beat := time.NewTicker(h.lim.Heartbeat)
	defer beat.Stop()
	for {
		select {
		case b := <-s.Frames():
			if !write(b) {
				return
			}
			continue
		default:
		}
		select {
		case b := <-s.Frames():
			if !write(b) {
				return
			}
		case <-beat.C:
			if !write([]byte(": ping\n\n")) {
				return
			}
		case <-s.Done():
			write(frame("bye", map[string]string{"reason": s.Reason()}))
			return
		case <-ctx.Done():
			if r.Context().Err() == nil {
				write(frame("bye", map[string]string{"reason": "renew"}))
			}
			return
		}
	}
}
