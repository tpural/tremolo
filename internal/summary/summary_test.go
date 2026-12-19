package summary

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

type fake struct {
	mu     sync.Mutex
	rows   []string
	answer string
	code   int
	asked  []string
	query  string
}

func setup(t *testing.T) (*Service, *fake, *time.Time) {
	f := &fake{code: 200, answer: `{"headline":"h","summary":"s","points":["p",""]}`}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if r.URL.Path == "/select/logsql/query" {
			f.query = r.URL.Query().Get("query")
			for i := len(f.rows) - 1; i >= 0; i-- { // newest first, as asked
				fmt.Fprintln(w, f.rows[i])
			}
			return
		}
		b, _ := io.ReadAll(r.Body)
		f.asked = append(f.asked, string(b))
		w.WriteHeader(f.code)
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": f.answer}}}})
	}))
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	now := time.Date(2026, 12, 19, 5, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	return &Service{
		LogsURL: u, URL: srv.URL, Model: "m", Client: srv.Client(), Log: slog.New(slog.DiscardHandler),
		Now: func() time.Time { mu.Lock(); defer mu.Unlock(); return now },
	}, f, &now
}

// settle asks until nothing is being written.
func settle(t *testing.T, s *Service, a Ask) Result {
	t.Helper()
	for range 200 {
		r, err := s.Get(context.Background(), a)
		if err != nil {
			t.Fatal(err)
		}
		if r.Status != "writing" && !r.Updating {
			return r
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("still writing")
	return Result{}
}

func TestNotes(t *testing.T) {
	s, f, now := setup(t)
	a := Ask{Key: "k", Query: "x", Prompt: "Who?", Write: true}
	if r := settle(t, s, a); r.Status != "empty" || len(f.asked) != 0 {
		t.Fatalf("no lines: %+v, asked %d", r, len(f.asked))
	}
	f.rows = []string{`{"_time":"1","line":"first","_stream":"x"}`, `{"_time":"2","line":"second"}`}
	look := a
	look.Write = false
	if r := settle(t, s, look); r.Status != "none" || len(f.asked) != 0 {
		t.Errorf("a guest started one: %+v", r)
	}
	r := settle(t, s, a)
	if r.Status != "ready" || r.Note.Headline != "h" || len(r.Note.Points) != 1 || r.Lines != 2 || r.Partial {
		t.Errorf("note: %+v", r)
	}
	if q := f.asked[0]; strings.Index(q, "first") > strings.Index(q, "second") || strings.Contains(q, "_stream") || !strings.Contains(q, "Who?") {
		t.Errorf("asked %s", q)
	}
	if f.query != "x | sort by (_time desc) | limit 400" {
		t.Errorf("query %q", f.query)
	}
	// The same lines don't ask again; new ones do, but not at once.
	*now = now.Add(time.Hour)
	settle(t, s, a)
	if len(f.asked) != 1 {
		t.Errorf("asked again for the same lines")
	}
	f.rows = append(f.rows, `{"_time":"3","line":"third"}`)
	settle(t, s, a)
	if len(f.asked) != 2 {
		t.Errorf("asked %d times after a new line", len(f.asked))
	}
	f.rows = append(f.rows, `{"_time":"4","line":"fourth"}`)
	settle(t, s, a)
	if len(f.asked) != 2 {
		t.Error("rewrote within minutes")
	}
	if r := settle(t, s, look); r.Status != "ready" {
		t.Errorf("a guest can't see it: %+v", r)
	}
}

func TestFailure(t *testing.T) {
	s, f, now := setup(t)
	f.rows, f.code = []string{`{"_time":"1"}`}, 503
	a := Ask{Key: "k", Query: "x", Write: true}
	if r := settle(t, s, a); r.Status != "failed" || r.Error == "" {
		t.Errorf("down: %+v", r)
	}
	settle(t, s, a)
	if len(f.asked) != 1 {
		t.Error("tried again at once")
	}
	f.code, *now = 200, now.Add(5*time.Minute)
	if r := settle(t, s, a); r.Status != "ready" {
		t.Errorf("after it's back: %+v", r)
	}
}

func TestText(t *testing.T) {
	rows := []string{strings.Repeat("a", maxText), "b", "c"}
	if got, n := join(rows); got != "b\nc" || n != 2 {
		t.Errorf("kept %d rows", n)
	}
	if got := clean("a\x1b[31m\u202eb\nc"+strings.Repeat("d", 50), 12); got != "a[31mb cddd…" {
		t.Errorf("clean %q", got)
	}
}
