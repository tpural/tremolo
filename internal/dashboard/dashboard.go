// Package dashboard loads dashboards written as YAML: built-in ones, plus any in
// a directory, which replace built-ins with the same id.
package dashboard

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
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
	Variables []string `json:"variables,omitempty"`
	// Hidden dashboards are used by built-in pages and left out of the navigation.
	Hidden bool    `json:"hidden,omitempty"`
	Panels []Panel `json:"panels"`
}

// Panel is one chart, number, table or log view.
type Panel struct {
	Title string `json:"title"`
	// Type is timeseries, stat, table, logs, terminal, countries or summary.
	Type string `json:"type"`
	// Query is MetricsQL (PromQL) for metric panels and LogsQL for logs, terminal, countries and summary panels.
	Query string `json:"query"`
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
	// Terminal names the log fields a terminal panel draws.
	Terminal *TerminalFields `json:"terminal,omitempty"`
	// Prompt, on a summary panel, says what the reader wants to know from the
	// lines. It's only sent to the AI model.
	Prompt string `json:"prompt,omitempty"`
	// Field, on a countries panel, is the log field holding an IP address.
	Field string `json:"field,omitempty"`
	// Link, on a logs panel, gives each line an "open" link built from its
	// fields (on a countries panel, each address, from Field), e.g. "?session={session}" to fill this dashboard's $session.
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
}

var panelTypes = []string{"timeseries", "stat", "table", "logs", "terminal", "countries", "summary"}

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
	if len(d.Panels) == 0 {
		errs = append(errs, errors.New("no panels"))
	}
	for i := range d.Panels {
		p := &d.Panels[i]
		if p.Type == "" {
			p.Type = "timeseries"
		}
		if !slices.Contains(panelTypes, p.Type) {
			errs = append(errs, fmt.Errorf("panel %q: type must be one of %v", p.Title, panelTypes))
		}
		if p.Query == "" {
			errs = append(errs, fmt.Errorf("panel %q: no query", p.Title))
		}
		if p.Width == 0 {
			p.Width = 6
		}
		if p.Type == "terminal" {
			t := TerminalFields{Prompt: "prompt", Command: "line", Output: "output"}
			if p.Terminal != nil {
				t.Note = p.Terminal.Note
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
			if p.Type != "logs" && p.Type != "countries" {
				errs = append(errs, fmt.Errorf("panel %q: link is only for logs and countries panels", p.Title))
			} else if !strings.HasPrefix(p.Link, "?") && (!strings.HasPrefix(p.Link, "/") || strings.HasPrefix(p.Link, "//")) {
				errs = append(errs, fmt.Errorf("panel %q: link must start with ? or / (a page of this site)", p.Title))
			}
		}
		if p.Width < 1 || p.Width > 12 {
			errs = append(errs, fmt.Errorf("panel %q: width must be 1-12", p.Title))
		}
	}
	return d, errors.Join(errs...)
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
