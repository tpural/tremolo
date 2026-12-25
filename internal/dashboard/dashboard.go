// Package dashboard loads dashboards written as YAML: built-in ones, plus any in
// a directory, which replace built-ins with the same id.
package dashboard

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"iter"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"sigs.k8s.io/yaml"
)

//go:embed builtin/*.yaml
var builtin embed.FS

// Dashboard is a page of panels.
type Dashboard struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	// Group places the dashboard in the navigation, e.g. "Services".
	Group string `json:"group,omitempty"`
	// Variables are filled in by the page, e.g. $host on a host page.
	Variables []Variable `json:"variables,omitempty"`
	// Hidden dashboards are used by built-in pages and left out of the navigation.
	Hidden bool `json:"hidden,omitempty"`
	// Range is the time range the page opens with, e.g. "7d" (default "1h").
	Range string `json:"range,omitempty"`
	// Panels come first on the page, then Sections.
	Panels   []Panel   `json:"panels"`
	Sections []Section `json:"sections,omitempty"`
	// Detail replaces the panels and sections while its variable has a value.
	Detail *Detail `json:"detail,omitempty"`
}

// Section is a titled group of panels.
type Section struct {
	Title string `json:"title"`
	// ID lets a link such as "#health" go to the section, opening it.
	ID string `json:"id,omitempty"`
	// Help is a line of text under the title.
	Help string `json:"help,omitempty"`
	// Collapsed sections start closed, and load nothing until opened.
	Collapsed bool    `json:"collapsed,omitempty"`
	Panels    []Panel `json:"panels"`
}

// Detail is a page about one thing, e.g. a session, shown in place of the
// dashboard while Variable has a value. The value is the page's title.
type Detail struct {
	Variable string `json:"variable"`
	// Back names the link to the dashboard (default: the dashboard's title).
	Back string `json:"back,omitempty"`
	// Label says what the dashboard's box to open one asks for, e.g. "Session id" (default: the variable).
	Label    string    `json:"label,omitempty"`
	Help     string    `json:"help,omitempty"`
	Panels   []Panel   `json:"panels"`
	Sections []Section `json:"sections,omitempty"`
}

// Panel is one chart, number, table or log view.
type Panel struct {
	Title string `json:"title"`
	// Help is a line of text under the title.
	Help string `json:"help,omitempty"`
	// Empty is shown instead of "No data" when a query finds nothing.
	Empty string `json:"empty,omitempty"`
	// Type is timeseries, stat, table, logs, terminal, countries, graph, summary, status or live.
	Type string `json:"type"`
	// Query is MetricsQL (PromQL) for metric panels and LogsQL for logs, terminal, countries, graph and summary panels.
	Query string `json:"query"`
	// Source, on timeseries, stat and table panels, is "metrics" (default) or "logs", which makes Query LogsQL:
	// timeseries count matching lines as bars, stats show Columns of the first row, tables a row per line.
	Source string `json:"source,omitempty"`
	// Columns are the fields a stat or table panel shows from logs.
	Columns []Column `json:"columns,omitempty"`
	// Checks are what a status panel checks, in place of Query.
	Checks []Check `json:"checks,omitempty"`
	// Legend names each series, e.g. "{{pod}}".
	Legend string `json:"legend,omitempty"`
	// Unit formats values: short, percent, percentunit, bytes, bytes/s, seconds, ms.
	Unit string `json:"unit,omitempty"`
	// Width is the share of a row out of 12.
	Width int `json:"width,omitempty"`
	// Stack stacks timeseries areas.
	Stack bool `json:"stack,omitempty"`
	// Thresholds color stat panels: warn at or above Warn, bad at or above Bad.
	Warn *float64 `json:"warn,omitempty"`
	Bad  *float64 `json:"bad,omitempty"`
	// Compare, on a stat panel, shows each number's change from the period of the
	// same length just before the time range.
	Compare bool `json:"compare,omitempty"`
	// Spark, on a stat panel from metrics, draws a small line of the value over
	// the time range under it.
	Spark bool `json:"spark,omitempty"`
	// Terminal names the log fields a terminal panel draws.
	Terminal *TerminalFields `json:"terminal,omitempty"`
	// Graph names the log fields a graph panel draws.
	Graph *GraphFields `json:"graph,omitempty"`
	// Live says how a live panel reads its log lines as they arrive.
	Live *LiveFields `json:"live,omitempty"`
	// Prompt, on a summary panel, says what the reader wants to know from the
	// lines. It's only sent to the AI model.
	Prompt string `json:"prompt,omitempty"`
	// Field, on a countries panel, is the log field holding an IP address.
	Field string `json:"field,omitempty"`
	// Link, on a logs panel, gives each line an "open" link built from its
	// fields (on a countries panel, each address, from Field; on a graph panel, each dot, as {id}), e.g. "?session={session}" to fill this dashboard's $session.
	// It must start with "?" or "/" (a page of this site).
	Link string `json:"link,omitempty"`
}

// TerminalFields are the log fields a terminal panel shows for each line, as a
// prompt, the command typed after it, the output under it and a note beside it.
// Empty fields take the defaults; a line without its command field shows its
// message instead.
type TerminalFields struct {
	Prompt  string `json:"prompt,omitempty"`
	Command string `json:"command,omitempty"`
	Output  string `json:"output,omitempty"`
	Note    string `json:"note,omitempty"`
	// Group puts lines with the same value, e.g. a session id, together under a heading.
	Group string `json:"group,omitempty"`
	// Duration is the field with how many milliseconds a command ran. Setting it shows the pause before each command.
	Duration string `json:"duration,omitempty"`
}

// GraphFields are the log fields of a graph panel, whose every line is a link
// between two things, the values of From and To. Links with the same Group are
// drawn together under its value.
type GraphFields struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Group string `json:"group"`
	// Note is a line about the group, Label says what links the two.
	Note  string `json:"note,omitempty"`
	Label string `json:"label,omitempty"`
	// Weight, from 0 to 1, makes a link's line thicker.
	Weight string `json:"weight,omitempty"`
	// Total is how many things the whole group has, for when the lines read
	// are only some of it (such as those of a time range).
	Total string `json:"total,omitempty"`
	// Countries says that From and To are IP addresses, and names their countries.
	Countries bool `json:"countries,omitempty"`
}

// Column is one field of the rows a LogsQL query returns.
type Column struct {
	Field string `json:"field"`
	Title string `json:"title"`
	// Format is text (default), time, country (of an IP address), badge, tags (a list
	// split at " · ", each a chip), bar (a number with a bar sized against the
	// column's largest), or a panel unit such as short or ms.
	Format string `json:"format,omitempty"`
	// Link makes the value a link built from the row's fields, as Panel.Link.
	Link string `json:"link,omitempty"`
	// Copy, on a table, adds buttons that copy a value or the whole column.
	Copy bool `json:"copy,omitempty"`
	// Highlight lists the values a badge or tag makes stand out.
	Highlight []string `json:"highlight,omitempty"`
	// Tones gives a badge or tag value a level of the status scale, shown with
	// its colour and icon: bad, warn, good, info, sleep or unknown. A value it
	// doesn't name, or a level it doesn't know, stays plain. It wins over Highlight.
	Tones map[string]string `json:"tones,omitempty"`
	Warn  *float64          `json:"warn,omitempty"`
	Bad   *float64          `json:"bad,omitempty"`
}

// Check is one thing a status panel watches: a number that's a problem when
// it's under Below or over Above. From metrics it's the query's first value,
// or 0 without one; from logs, how many lines match.
type Check struct {
	// Title names the problem, e.g. "Sensor is silent", and OK its absence, e.g. "sensor reporting" (default: Title).
	Title  string   `json:"title"`
	OK     string   `json:"ok,omitempty"`
	Source string   `json:"source,omitempty"`
	Query  string   `json:"query"`
	Below  *float64 `json:"below,omitempty"`
	Above  *float64 `json:"above,omitempty"`
	// Problem says what's wrong and what to do. {value} is the number.
	Problem string `json:"problem"`
	// Level is bad (default) or warn.
	Level string `json:"level,omitempty"`
	// Link goes to more about the problem: a page of this site, or "#id" of a section.
	Link string `json:"link,omitempty"`
}

var (
	panelTypes = []string{"timeseries", "stat", "table", "logs", "terminal", "countries", "graph", "summary", "status", "live"}
	sources    = []string{"", "metrics", "logs"}
	formats    = []string{"", "text", "time", "country", "badge", "tags", "bar", "short", "percent", "percentunit", "bytes", "bytes/s", "seconds", "ms", "celsius"}
	// ranges are the ones the page's picker offers.
	ranges = []string{"", "15m", "1h", "6h", "24h", "7d", "30d", "90d", "1y"}
)

var sectionID = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

var fieldName = regexp.MustCompile(`^[A-Za-z_][\w.]*$`)

// Store holds dashboards by id.
type Store struct {
	list []Dashboard
	byID map[string]Dashboard
}

// Load reads the built-in dashboards and then dir, if set.
func Load(dir string) (*Store, error) {
	s := &Store{byID: map[string]Dashboard{}}
	if err := s.readFS(builtin, "builtin"); err != nil {
		return nil, err
	}
	if dir != "" {
		if err := s.readFS(os.DirFS(dir), "."); err != nil {
			return nil, err
		}
	}
	for _, d := range s.byID {
		s.list = append(s.list, d)
	}
	slices.SortFunc(s.list, func(a, b Dashboard) int {
		if c := strings.Compare(a.Group, b.Group); c != 0 {
			return c
		}
		return strings.Compare(a.Title, b.Title)
	})
	return s, nil
}

func (s *Store) readFS(fsys fs.FS, root string) error {
	var errs []error
	err := fs.WalkDir(fsys, root, func(path string, e fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// ConfigMap volumes keep the real files in hidden ..data directories.
		hidden := path != root && strings.HasPrefix(e.Name(), ".")
		if e.IsDir() {
			if hidden {
				return fs.SkipDir
			}
			return nil
		}
		if ext := filepath.Ext(path); hidden || (ext != ".yaml" && ext != ".yml") {
			return nil
		}
		b, err := fs.ReadFile(fsys, path)
		if err != nil {
			return err
		}
		d, err := Parse(b)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", path, err))
			return nil
		}
		s.byID[d.ID] = d
		return nil
	})
	return errors.Join(append(errs, err)...)
}

// Parse reads and validates one dashboard.
func Parse(b []byte) (Dashboard, error) {
	var d Dashboard
	if err := yaml.UnmarshalStrict(b, &d); err != nil {
		return d, err
	}
	var errs []error
	if d.ID == "" || d.Title == "" {
		errs = append(errs, errors.New("id and title are required"))
	}
	if len(d.Panels) == 0 && len(d.Sections) == 0 {
		errs = append(errs, errors.New("no panels"))
	}
	if !slices.Contains(ranges, d.Range) {
		errs = append(errs, fmt.Errorf("range must be one of %v", ranges[1:]))
	}
	errs = append(errs, checkVariables(d.Variables)...)
	errs = append(errs, checkPage(&d.Panels, d.Sections)...)
	if d.Detail != nil {
		if !slices.ContainsFunc(d.Variables, func(v Variable) bool { return v.Name == d.Detail.Variable && len(v.Choices) == 0 }) {
			errs = append(errs, fmt.Errorf("detail: variable %q must be one of the dashboard's variables, without choices", d.Detail.Variable))
		}
		if len(d.Detail.Panels) == 0 && len(d.Detail.Sections) == 0 {
			errs = append(errs, errors.New("detail: no panels"))
		}
		errs = append(errs, checkPage(&d.Detail.Panels, d.Detail.Sections)...)
	}
	errs = append(errs, checkLiveTitles(d)...)
	seen := map[string]bool{}
	for p := range d.summaries() {
		if seen[p.Title] {
			errs = append(errs, fmt.Errorf("two summary panels are titled %q", p.Title))
		}
		seen[p.Title] = true
	}
	return d, errors.Join(errs...)
}

// checkPage validates a page's panels and sections and fills in their
// defaults, so panels is never null in JSON.
func checkPage(panels *[]Panel, sections []Section) []error {
	var errs []error
	if *panels == nil {
		*panels = []Panel{}
	}
	for i := range *panels {
		errs = append(errs, checkPanel(&(*panels)[i])...)
	}
	ids := map[string]bool{}
	for _, s := range sections {
		if s.Title == "" {
			errs = append(errs, errors.New("a section has no title"))
		}
		if len(s.Panels) == 0 {
			errs = append(errs, fmt.Errorf("section %q: no panels", s.Title))
		}
		if s.ID != "" && !sectionID.MatchString(s.ID) {
			errs = append(errs, fmt.Errorf("section %q: id must be lowercase letters, digits and dashes", s.Title))
		}
		if s.ID != "" && ids[s.ID] {
			errs = append(errs, fmt.Errorf("section %q: id %q is used twice", s.Title, s.ID))
		}
		ids[s.ID] = true
		for i := range s.Panels {
			errs = append(errs, checkPanel(&s.Panels[i])...)
		}
	}
	links := slices.Clone(*panels)
	for _, s := range sections {
		links = append(links, s.Panels...)
	}
	for _, p := range links {
		for _, c := range p.Checks {
			if id, ok := strings.CutPrefix(c.Link, "#"); ok && !ids[id] {
				errs = append(errs, fmt.Errorf("check %q: no section has id %q", c.Title, id))
			}
		}
	}
	return errs
}

// siteLink reports whether a link stays on this site.
func siteLink(l string) bool {
	return strings.HasPrefix(l, "?") || (strings.HasPrefix(l, "/") && !strings.HasPrefix(l, "//"))
}

func checkPanel(p *Panel) []error {
	var errs []error
	if p.Type == "" {
		p.Type = "timeseries"
	}
	if !slices.Contains(panelTypes, p.Type) {
		errs = append(errs, fmt.Errorf("panel %q: type must be one of %v", p.Title, panelTypes))
	}
	if p.Type == "status" {
		errs = append(errs, checkStatus(p)...)
	} else {
		if p.Query == "" {
			errs = append(errs, fmt.Errorf("panel %q: no query", p.Title))
		}
		if len(p.Checks) > 0 {
			errs = append(errs, fmt.Errorf("panel %q: checks are only for status panels", p.Title))
		}
	}
	errs = append(errs, checkColumns(p)...)
	if p.Width == 0 {
		p.Width = 6
	}
	if p.Type == "terminal" {
		t := TerminalFields{Prompt: "prompt", Command: "line", Output: "output"}
		if p.Terminal != nil {
			t.Note, t.Group, t.Duration = p.Terminal.Note, p.Terminal.Group, p.Terminal.Duration
			for dst, src := range map[*string]string{&t.Prompt: p.Terminal.Prompt, &t.Command: p.Terminal.Command, &t.Output: p.Terminal.Output} {
				if src != "" {
					*dst = src
				}
			}
		}
		p.Terminal = &t
	} else if p.Terminal != nil {
		errs = append(errs, fmt.Errorf("panel %q: terminal is only for terminal panels", p.Title))
	}
	errs = append(errs, checkGraph(p)...)
	errs = append(errs, checkLive(p)...)
	if (p.Type == "summary") != (strings.TrimSpace(p.Prompt) != "") {
		errs = append(errs, fmt.Errorf("panel %q: summary panels need a prompt, and only they take one", p.Title))
	}
	if p.Type == "countries" {
		if !fieldName.MatchString(p.Field) {
			errs = append(errs, fmt.Errorf("panel %q: field must name the log field with the IP address", p.Title))
		}
	} else if p.Field != "" {
		errs = append(errs, fmt.Errorf("panel %q: field is only for countries panels", p.Title))
	}
	if p.Link != "" {
		if !slices.Contains([]string{"logs", "countries", "graph", "live"}, p.Type) {
			errs = append(errs, fmt.Errorf("panel %q: link is only for logs, countries, graph and live panels", p.Title))
		} else if !siteLink(p.Link) {
			errs = append(errs, fmt.Errorf("panel %q: link must start with ? or / (a page of this site)", p.Title))
		}
	}
	if p.Width < 1 || p.Width > 12 {
		errs = append(errs, fmt.Errorf("panel %q: width must be 1-12", p.Title))
	}
	return errs
}

func checkGraph(p *Panel) []error {
	if (p.Type == "graph") != (p.Graph != nil) {
		return []error{fmt.Errorf("panel %q: graph panels need graph, and only they take it", p.Title)}
	}
	if p.Graph == nil {
		return nil
	}
	g := p.Graph
	for _, f := range []string{g.From, g.To, g.Group} {
		if !fieldName.MatchString(f) {
			return []error{fmt.Errorf("panel %q: graph needs the log fields from, to and group", p.Title)}
		}
	}
	for _, f := range []string{g.Note, g.Label, g.Weight, g.Total} {
		if f != "" && !fieldName.MatchString(f) {
			return []error{fmt.Errorf("panel %q: graph: %q isn't a log field", p.Title, f)}
		}
	}
	return nil
}

func checkStatus(p *Panel) []error {
	var errs []error
	if p.Query != "" {
		errs = append(errs, fmt.Errorf("panel %q: status panels have checks, not a query", p.Title))
	}
	if len(p.Checks) == 0 {
		errs = append(errs, fmt.Errorf("panel %q: no checks", p.Title))
	}
	for _, c := range p.Checks {
		if c.Title == "" || c.Query == "" || c.Problem == "" {
			errs = append(errs, fmt.Errorf("check %q: title, query and problem are required", c.Title))
		}
		if c.Below == nil && c.Above == nil {
			errs = append(errs, fmt.Errorf("check %q: set below, above or both", c.Title))
		}
		if !slices.Contains(sources, c.Source) {
			errs = append(errs, fmt.Errorf("check %q: source must be metrics or logs", c.Title))
		}
		if !slices.Contains([]string{"", "bad", "warn"}, c.Level) {
			errs = append(errs, fmt.Errorf("check %q: level must be bad or warn", c.Title))
		}
		if c.Link != "" && !siteLink(c.Link) && !strings.HasPrefix(c.Link, "#") {
			errs = append(errs, fmt.Errorf("check %q: link must start with ?, / or #", c.Title))
		}
	}
	return errs
}

func checkColumns(p *Panel) []error {
	var errs []error
	if !slices.Contains(sources, p.Source) {
		errs = append(errs, fmt.Errorf("panel %q: source must be metrics or logs", p.Title))
	}
	if p.Source != "" && !slices.Contains([]string{"timeseries", "stat", "table"}, p.Type) {
		errs = append(errs, fmt.Errorf("panel %q: source is only for timeseries, stat and table panels", p.Title))
	}
	wants := p.Source == "logs" && (p.Type == "stat" || p.Type == "table")
	if wants != (len(p.Columns) > 0) {
		errs = append(errs, fmt.Errorf("panel %q: columns go with stat and table panels whose source is logs", p.Title))
	}
	for _, c := range p.Columns {
		if !fieldName.MatchString(c.Field) || c.Title == "" {
			errs = append(errs, fmt.Errorf("panel %q: each column needs a field and a title", p.Title))
		}
		if !slices.Contains(formats, c.Format) {
			errs = append(errs, fmt.Errorf("panel %q: column format must be one of %v", p.Title, formats[1:]))
		}
		if c.Link != "" && !siteLink(c.Link) {
			errs = append(errs, fmt.Errorf("panel %q: link must start with ? or / (a page of this site)", p.Title))
		}
		if c.Copy && p.Type != "table" {
			errs = append(errs, fmt.Errorf("panel %q: copy is only for table columns", p.Title))
		}
	}
	return errs
}

// List returns every dashboard, by group and title.
func (s *Store) List() []Dashboard { return s.list }

// Get returns a dashboard by id.
func (s *Store) Get(id string) (Dashboard, bool) {
	d, ok := s.byID[id]
	return d, ok
}

var varRef = regexp.MustCompile(`\$(\w+)`)

// Substitute fills $name variables into a query the way the page does: their
// values are safe inside a quoted string. It also lists the ones the query
// uses that are empty.
func Substitute(query string, vars map[string]string) (string, []string) {
	var missing []string
	out := varRef.ReplaceAllStringFunc(query, func(m string) string {
		v, ok := vars[m[1:]]
		if !ok {
			return m
		}
		if v == "" {
			missing = append(missing, m[1:])
		}
		return strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(v)
	})
	return out, missing
}

// summaries are the summary panels, wherever they are on the dashboard.
func (d Dashboard) summaries() iter.Seq[Panel] {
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
				if p.Type == "summary" && !yield(p) {
					return
				}
			}
		}
	}
}

// Summary finds a summary panel by its title.
func (d Dashboard) Summary(title string) (Panel, bool) {
	for p := range d.summaries() {
		if p.Title == title {
			return p, true
		}
	}
	return Panel{}, false
}
