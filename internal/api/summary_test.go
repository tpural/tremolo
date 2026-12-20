package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/tpural/tremolo/internal/dashboard"
	"github.com/tpural/tremolo/internal/summary"
)

func TestSummary(t *testing.T) {
	var asked atomic.Int32
	var queries sync.Map
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/select/") {
			queries.Store(strings.Split(r.FormValue("query"), " |")[0], true)
			_, _ = w.Write([]byte(`{"_time":"1","line":"ls"}` + "\n"))
			return
		}
		asked.Add(1)
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"headline\":\"h\",\"summary\":\"s\",\"points\":[]}"}}]}`))
	}))
	defer up.Close()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a.yaml"), []byte(`
id: a
title: A
variables:
  - ip
  - {name: who, choices: [{name: all, title: All, query: "*"}, {name: some, title: Some, query: 'kind:="a b"'}]}
panels:
  - {title: picked, type: summary, query: 'x $who', prompt: p}
  - {title: all, type: summary, query: x, prompt: p}
  - {title: logs, type: logs, query: x}
detail:
  variable: ip
  panels: [{title: one, type: summary, query: 'ip:="$ip"', prompt: p}]
`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := dashboard.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(up.URL)
	log := slog.New(slog.DiscardHandler)
	h := New(Options{
		Dashboards: store, UI: fstest.MapFS{}, Log: log,
		Summaries: &summary.Service{LogsURL: u, URL: up.URL, Model: "m", Client: up.Client(), Log: log},
	})
	get := func(path string) (int, string) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/dashboards/a/summary/"+path, nil))
		return w.Code, w.Body.String()
	}
	for path, want := range map[string]int{"logs?range=60": 404, "none?range=60": 404, "all": 400, "all?range=-5": 400, "one?range=60": 400} {
		if code, body := get(path); code != want {
			t.Errorf("%s: %d %s, want %d", path, code, body, want)
		}
	}
	ready := func(path string) {
		t.Helper()
		for range 200 {
			if _, body := get(path); strings.Contains(body, `"ready"`) {
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		t.Fatalf("%s never ready", path)
	}
	ready("all?range=60&var-ip=1")
	ready("all?range=60&var-ip=2") // doesn't use ip: the same note
	if n := asked.Load(); n != 1 {
		t.Errorf("asked %d times for one note", n)
	}
	ready("one?range=60&var-ip=1")
	ready("one?range=60&var-ip=2")
	if n := asked.Load(); n != 3 {
		t.Errorf("asked %d times in all, want 3", n)
	}
	// Unset, the default and an unknown name are one note; a query in the address is never used.
	ready("picked?range=60")
	ready("picked?range=60&var-who=all")
	ready("picked?range=60&var-who=secret:*")
	ready("picked?range=60&var-who=some")
	if n := asked.Load(); n != 5 {
		t.Errorf("asked %d times in all, want 5", n)
	}
	if _, ok := queries.Load(`x *`); !ok {
		t.Error("the default's query wasn't asked")
	}
	if _, ok := queries.Load(`x kind:="a b"`); !ok {
		t.Error("the choice's query wasn't asked")
	}
	queries.Range(func(k, _ any) bool {
		if strings.Contains(k.(string), "secret") {
			t.Errorf("asked %q", k)
		}
		return true
	})
}
