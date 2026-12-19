package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

type fakeCountries map[string]string

func (f fakeCountries) Country(ip string) string { return f[ip] }

func TestGeo(t *testing.T) {
	ask := func(c Countries, body string) *httptest.ResponseRecorder {
		h := New(Options{Countries: c, Log: slog.New(slog.DiscardHandler), UI: fstest.MapFS{}})
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/geo", strings.NewReader(body)))
		return w
	}
	db := fakeCountries{"192.0.2.1": "FR"}
	if w := ask(db, `{"ips":["192.0.2.1","10.0.0.1","<b>"]}`); w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"countries":{"192.0.2.1":"FR"}}` {
		t.Errorf("lookup: %d %s", w.Code, w.Body)
	}
	if w := ask(db, `{"ips":["`+strings.Repeat(`1","`, maxLookup)+`"]}`); w.Code != 400 {
		t.Errorf("too many: %d", w.Code)
	}
	if w := ask(nil, `{"ips":[]}`); w.Code != 404 {
		t.Errorf("no database: %d", w.Code)
	}
}
