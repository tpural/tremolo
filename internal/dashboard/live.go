package dashboard

import (
	"errors"
	"fmt"
	"iter"
	"regexp"
	"slices"
	"time"
)

// LiveFields say how a live panel reads its log lines as they arrive: which
// field ties lines into one connection (a session, a request id), which
// lines open and close one, and what to show of each.
type LiveFields struct {
	// Key is the field whose value ties lines into one connection.
	Key string `json:"key"`
	// Type is the field saying what a line is; Start and End are its values
	// on the lines that open and close a connection.
	Type  string `json:"type,omitempty"`
	Start string `json:"start,omitempty"`
	End   string `json:"end,omitempty"`
	// Idle is how long a connection may go without a line before it's taken
	// as gone (default 10m).
	Idle string `json:"idle,omitempty"`
	// Window is how far back the panel looks when it opens (default 1h, at most 24h).
	Window string `json:"window,omitempty"`
	// Columns are shown for each connection: the newest value of each field.
	Columns []Column `json:"columns,omitempty"`
	// Feed are the fields each line of the feed shows (default _msg).
	Feed []string `json:"feed,omitempty"`
}

// Live panels' defaults and bounds.
const (
	DefaultLiveIdle   = 10 * time.Minute
	DefaultLiveWindow = time.Hour
	MaxLiveWindow     = 24 * time.Hour
	maxLiveColumns    = 12
	maxLiveFeed       = 8
)

// IdleFor is how long a connection may be quiet before it's taken as gone.
func (l LiveFields) IdleFor() time.Duration { return durationOr(l.Idle, DefaultLiveIdle) }

// WindowFor is how far back a live panel looks when it opens.
func (l LiveFields) WindowFor() time.Duration { return durationOr(l.Window, DefaultLiveWindow) }

func durationOr(s string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(s); err == nil && d > 0 {
		return d
	}
	return def
}

var linkField = regexp.MustCompile(`\{([\w.]+)\}`)

// LiveFieldNames are every log field a live panel shows or links with,
// without repeats: the only ones the server passes on to the browser.
func (p Panel) LiveFieldNames() []string {
	if p.Live == nil {
		return nil
	}
	l := p.Live
	out := []string{l.Key}
	add := func(f string) {
		if f != "" && !slices.Contains(out, f) {
			out = append(out, f)
		}
	}
	add(l.Type)
	links := []string{p.Link}
	for _, c := range l.Columns {
		add(c.Field)
		links = append(links, c.Link)
	}
	for _, f := range l.FeedFields() {
		add(f)
	}
	for _, t := range links {
		for _, m := range linkField.FindAllStringSubmatch(t, -1) {
			add(m[1])
		}
	}
	return out
}

// FeedFields are the fields each line of the feed shows.
func (l LiveFields) FeedFields() []string {
	if len(l.Feed) == 0 {
		return []string{"_msg"}
	}
	return l.Feed
}

func checkLive(p *Panel) []error {
	if (p.Type == "live") != (p.Live != nil) {
		return []error{fmt.Errorf("panel %q: live panels need live, and only they take it", p.Title)}
	}
	if p.Live == nil {
		return nil
	}
	l := p.Live
	var errs []error
	bad := func(format string, a ...any) {
		errs = append(errs, fmt.Errorf("panel %q: live: "+format, append([]any{p.Title}, a...)...))
	}
	if !fieldName.MatchString(l.Key) {
		bad("key must name the log field that ties lines into one connection")
	}
	if l.Type != "" && !fieldName.MatchString(l.Type) {
		bad("%q isn't a log field", l.Type)
	}
	if (l.Start != "" || l.End != "") && l.Type == "" {
		bad("start and end need type, the field they're values of")
	}
	if l.Start != "" && l.Start == l.End {
		bad("start and end must differ")
	}
	for name, v := range map[string]string{"idle": l.Idle, "window": l.Window} {
		if v == "" {
			continue
		}
		d, err := time.ParseDuration(v)
		switch {
		case err != nil:
			bad("%s must be a duration such as 10m", name)
		case d < time.Minute || d > MaxLiveWindow:
			bad("%s must be from 1m to 24h", name)
		}
	}
	if len(l.Columns) > maxLiveColumns {
		bad("at most %d columns", maxLiveColumns)
	}
	for _, c := range l.Columns {
		if !fieldName.MatchString(c.Field) || c.Title == "" {
			bad("each column needs a field and a title")
		}
		if !slices.Contains(formats, c.Format) {
			bad("column format must be one of %v", formats[1:])
		}
		if c.Link != "" && !siteLink(c.Link) {
			bad("link must start with ? or / (a page of this site)")
		}
		if c.Copy {
			bad("copy is only for table columns")
		}
	}
	if len(l.Feed) > maxLiveFeed {
		bad("at most %d feed fields", maxLiveFeed)
	}
	for _, f := range l.Feed {
		if !fieldName.MatchString(f) {
			bad("feed: %q isn't a log field", f)
		}
	}
	return errs
}

// panelsOfType are the panels of a type, wherever they are on the dashboard.
func (d Dashboard) panelsOfType(typ string) iter.Seq[Panel] {
	return func(yield func(Panel) bool) {
		for p := range d.AllPanels() {
			if p.Type == typ && !yield(p) {
				return
			}
		}
	}
}

// AllPanels are every panel of the dashboard: its own, its sections' and its
// detail page's.
func (d Dashboard) AllPanels() iter.Seq[Panel] {
	return func(yield func(Panel) bool) {
		pages := [][]Panel{d.Panels}
		sections := d.Sections
		if d.Detail != nil {
			pages = append(pages, d.Detail.Panels)
			sections = slices.Concat(sections, d.Detail.Sections)
		}
		for _, s := range sections {
			pages = append(pages, s.Panels)
		}
		for _, panels := range pages {
			for _, p := range panels {
				if !yield(p) {
					return
				}
			}
		}
	}
}

// LivePanel finds a live panel by its title.
func (d Dashboard) LivePanel(title string) (Panel, bool) {
	for p := range d.panelsOfType("live") {
		if p.Title == title {
			return p, true
		}
	}
	return Panel{}, false
}

func checkLiveTitles(d Dashboard) []error {
	var errs []error
	seen := map[string]bool{}
	for p := range d.panelsOfType("live") {
		if p.Title == "" {
			errs = append(errs, errors.New("a live panel needs a title"))
		} else if seen[p.Title] {
			errs = append(errs, fmt.Errorf("two live panels are titled %q", p.Title))
		}
		seen[p.Title] = true
	}
	return errs
}
