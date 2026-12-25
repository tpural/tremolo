package dashboard

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBuiltinsAreValid(t *testing.T) {
	s, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if len(s.List()) == 0 {
		t.Fatal("no built-in dashboards")
	}
}

func TestDirOverridesBuiltin(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("errors.yaml", "id: errors\ntitle: Mine\npanels: [{title: x, query: up}]\n")
	write("extra.yml", "id: extra\ntitle: Extra\ngroup: Services\npanels: [{title: x, query: up, type: stat}]\n")
	write("notes.txt", "ignored")
	// ConfigMap volumes keep files in hidden directories next to symlinks.
	if err := os.Mkdir(filepath.Join(dir, "..data"), 0o700); err != nil {
		t.Fatal(err)
	}
	write("..data/hidden.yaml", "not: valid")

	s, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if d, _ := s.Get("errors"); d.Title != "Mine" {
		t.Fatalf("errors = %+v", d)
	}
	d, ok := s.Get("extra")
	if !ok || d.Panels[0].Width != 6 {
		t.Fatalf("extra = %+v", d)
	}
}

func TestParseErrors(t *testing.T) {
	tests := map[string]string{
		"id and title":            "panels: [{title: x, query: up}]",
		"no panels":               "id: a\ntitle: A",
		"type must be":            "id: a\ntitle: A\npanels: [{title: x, query: up, type: pie}]",
		"no query":                "id: a\ntitle: A\npanels: [{title: x}]",
		"width must be":           "id: a\ntitle: A\npanels: [{title: x, query: up, width: 13}]",
		`unknown field "q"`:       "id: a\ntitle: A\npanels: [{title: x, q: up}]",
		"only for terminal":       "id: a\ntitle: A\npanels: [{title: x, query: up, terminal: {note: n}}]",
		"only for logs":           "id: a\ntitle: A\npanels: [{title: x, query: up, link: '?a={b}'}]",
		"graph panels need graph": "id: a\ntitle: A\npanels: [{title: x, type: graph, query: '*'}]",
		"only they take it":       "id: a\ntitle: A\npanels: [{title: x, type: logs, query: '*', graph: {from: a, to: b, group: g}}]",
		"from, to and group":      "id: a\ntitle: A\npanels: [{title: x, type: graph, query: '*', graph: {from: a, to: b}}]",
		"isn't a log field":       "id: a\ntitle: A\npanels: [{title: x, type: graph, query: '*', graph: {from: a, to: b, group: g, label: 'x | y'}}]",
		"field must name":         "id: a\ntitle: A\npanels: [{title: x, type: countries, query: '*', field: 'a) | x'}]",
		"only for countr":         "id: a\ntitle: A\npanels: [{title: x, query: up, field: ip}]",
		"need a prompt":           "id: a\ntitle: A\npanels: [{title: x, type: summary, query: '*'}]",
		"two choices named":       "id: a\ntitle: A\nvariables: [{name: v, choices: [{name: x, title: X, query: q}, {name: x, title: Z, query: r}]}]\npanels: [{title: x, query: up}]",
		"needs a title":           "id: a\ntitle: A\nvariables: [{name: v, choices: [{name: x, title: X}]}]\npanels: [{title: x, query: up}]",
		"choice name":             "id: a\ntitle: A\nvariables: [{name: v, choices: [{name: 'A b', title: X, query: q}]}]\npanels: [{title: x, query: up}]",
		"can't use other":         "id: a\ntitle: A\nvariables: [{name: v, choices: [{name: x, title: X, query: 'a:=$b'}]}]\npanels: [{title: x, query: up}]",
		"and not \"range\"":       "id: a\ntitle: A\nvariables: [{name: range, choices: [{name: x, title: X, query: q}]}]\npanels: [{title: x, query: up}]",
		"listed twice":            "id: a\ntitle: A\nvariables: [v, {name: v, choices: [{name: x, title: X, query: q}]}]\npanels: [{title: x, query: up}]",
		"goes with choices":       "id: a\ntitle: A\nvariables: [{name: v, title: V}]\npanels: [{title: x, query: up}]",
		"unknown field":           "id: a\ntitle: A\nvariables: [{name: v, label: V}]\npanels: [{title: x, query: up}]",
		"without choices":         "id: a\ntitle: A\nvariables: [{name: v, choices: [{name: x, title: X, query: q}]}]\npanels: [{title: x, query: up}]\ndetail: {variable: v, panels: [{title: in, query: up}]}",
		"are titled":              "id: a\ntitle: A\nvariables: [ip]\npanels: [{title: x, type: summary, query: '*', prompt: p}]\ndetail: {variable: ip, panels: [{title: x, type: summary, query: '*', prompt: p}]}",
		"only they take":          "id: a\ntitle: A\npanels: [{title: x, query: up, prompt: y}]",
		"must start with":         "id: a\ntitle: A\npanels: [{title: x, type: logs, query: '*', link: 'javascript:alert(1)'}]",
		"range must be":           "id: a\ntitle: A\nrange: 5d\npanels: [{title: x, query: up}]",
		"has no title":            "id: a\ntitle: A\nsections: [{panels: [{title: x, query: up}]}]",
		`"s": no panels`:          "id: a\ntitle: A\nsections: [{title: s}]",
		"used twice":              "id: a\ntitle: A\nsections: [{title: s, id: b, panels: [{title: x, query: up}]}, {title: t, id: b, panels: [{title: x, query: up}]}]",
		"id must be":              "id: a\ntitle: A\nsections: [{title: s, id: 'A b', panels: [{title: x, query: up}]}]",
		`panel "deep": no`:        "id: a\ntitle: A\nsections: [{title: s, panels: [{title: deep}]}]",
		"dashboard's var":         "id: a\ntitle: A\npanels: [{title: x, query: up}]\ndetail: {variable: ip, panels: [{title: x, query: up}]}",
		"detail: no panels":       "id: a\ntitle: A\nvariables: [ip]\npanels: [{title: x, query: up}]\ndetail: {variable: ip}",
		`panel "in": no`:          "id: a\ntitle: A\nvariables: [ip]\npanels: [{title: x, query: up}]\ndetail: {variable: ip, panels: [{title: in}]}",
		"source must be":          "id: a\ntitle: A\npanels: [{title: x, query: up, source: sql}]",
		"source is only":          "id: a\ntitle: A\npanels: [{title: x, type: logs, query: '*', source: logs}]",
		"columns go with":         "id: a\ntitle: A\npanels: [{title: x, type: table, query: '*', source: logs}]",
		"field and a title":       "id: a\ntitle: A\npanels: [{title: x, type: table, query: '*', source: logs, columns: [{field: 'a b', title: A}]}]",
		"column format":           "id: a\ntitle: A\npanels: [{title: x, type: table, query: '*', source: logs, columns: [{field: a, title: A, format: html}]}]",
		"only for table":          "id: a\ntitle: A\npanels: [{title: x, type: stat, query: '*', source: logs, columns: [{field: a, title: A, copy: true}]}]",
		"page of this site":       "id: a\ntitle: A\npanels: [{title: x, type: table, query: '*', source: logs, columns: [{field: a, title: A, link: 'https://evil.example'}]}]",
		"no checks":               "id: a\ntitle: A\npanels: [{title: x, type: status}]",
		"not a query":             "id: a\ntitle: A\npanels: [{title: x, type: status, query: up}]",
		"only for status":         "id: a\ntitle: A\npanels: [{title: x, query: up, checks: [{title: c}]}]",
		"below, above":            "id: a\ntitle: A\npanels: [{type: status, checks: [{title: c, query: up, problem: p}]}]",
		"level must be":           "id: a\ntitle: A\npanels: [{type: status, checks: [{title: c, query: up, problem: p, below: 1, level: page}]}]",
		"no section has id":       "id: a\ntitle: A\npanels: [{type: status, checks: [{title: c, query: up, problem: p, below: 1, link: '#x'}]}]",
		"?, / or #":               "id: a\ntitle: A\npanels: [{type: status, checks: [{title: c, query: up, problem: p, below: 1, link: 'javascript:x'}]}]",
		"site)":                   "id: a\ntitle: A\npanels: [{title: x, type: logs, query: '*', link: '//evil.example/{b}'}]",
	}
	for want, body := range tests {
		if _, err := Parse([]byte(body)); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Parse(%q) = %v, want %q", body, err, want)
		}
	}
}

func TestTerminalFieldDefaults(t *testing.T) {
	d, err := Parse([]byte("id: a\ntitle: A\npanels:\n- {title: x, type: terminal, query: '*'}\n- {title: y, type: terminal, query: '*', terminal: {command: cmd, note: how}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := *d.Panels[0].Terminal, (TerminalFields{Prompt: "prompt", Command: "line", Output: "output"}); got != want {
		t.Errorf("defaults = %+v, want %+v", got, want)
	}
	if got, want := *d.Panels[1].Terminal, (TerminalFields{Prompt: "prompt", Command: "cmd", Output: "output", Note: "how"}); got != want {
		t.Errorf("set = %+v, want %+v", got, want)
	}
}

func TestSubstitute(t *testing.T) {
	got, missing := Substitute(`ip:="$ip" host:="$host" cost:$5`, map[string]string{"ip": `a" or b\`, "host": ""})
	if want := `ip:="a\" or b\\" host:="" cost:$5`; got != want || len(missing) != 1 || missing[0] != "host" {
		t.Errorf("got %s, missing %v", got, missing)
	}
}

func TestChoices(t *testing.T) {
	d, err := Parse([]byte(`
id: a
title: A
variables:
  - ip
  - name: level
    title: Show
    choices:
      - {name: all, title: Everything, query: "*"}
      - {name: errors, title: Only errors, query: 'level:in("error", "fatal")'}
panels: [{title: x, type: logs, query: '$level'}]
`))
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(d.Variables)
	if err != nil || !strings.HasPrefix(string(b), `["ip",{"name":"level","title":"Show","choices":[`) {
		t.Errorf("variables in JSON = %s, %v", b, err)
	}
	for _, tt := range []struct{ level, want string }{
		{"", `* ip:="a\"b" $levels`},
		{"errors", `level:in("error", "fatal") ip:="a\"b" $levels`},
		{`x" or *`, `* ip:="a\"b" $levels`},
	} {
		got, missing := d.Fill(`$level ip:="$ip" $levels`, func(name string) string {
			return map[string]string{"ip": `a"b`, "level": tt.level}[name]
		})
		if got != tt.want || len(missing) != 0 {
			t.Errorf("level %q: %s, missing %v", tt.level, got, missing)
		}
	}
	// Text from the address that looks like a variable stays text.
	if got, _ := d.Fill(`ip:="$ip"`, func(string) string { return "$level" }); got != `ip:="$level"` {
		t.Errorf("got %s", got)
	}
}

func TestSectionsAndDetail(t *testing.T) {
	d, err := Parse([]byte(`
id: a
title: A
range: 7d
variables: [ip]
sections:
  - title: Health
    id: health
    collapsed: true
    panels:
      - {type: status, checks: [{title: Up, query: up, below: 1, problem: Down, link: "#health"}]}
detail:
  variable: ip
  panels:
    - {title: Who, type: stat, source: logs, query: "*", columns: [{field: n, title: Lines, format: short}]}
    - {title: Replay, type: terminal, query: "*", terminal: {group: session, duration: ms}}
`))
	if err != nil {
		t.Fatal(err)
	}
	if d.Panels == nil {
		t.Error("panels would be null in JSON")
	}
	if w := d.Sections[0].Panels[0].Width; w != 6 {
		t.Errorf("a section's panel has width %d, want the default", w)
	}
	if g := d.Detail.Panels[1].Terminal; g.Group != "session" || g.Duration != "ms" || g.Command != "line" {
		t.Errorf("terminal = %+v", g)
	}
}

func TestLivePanels(t *testing.T) {
	d, err := Parse([]byte(`
id: a
title: A
panels:
  - title: Now
    type: live
    query: 'service.name:=ssh-sensor'
    link: "?session={session}&from={src_ip}"
    live:
      key: session
      type: type
      start: session_start
      end: session_end
      idle: 15m
      columns: [{field: src_ip, title: Address, format: country}, {field: user, title: User, link: "/d/users?u={uid}"}]
      feed: [type, line]
`))
	if err != nil {
		t.Fatal(err)
	}
	p, ok := d.LivePanel("Now")
	if !ok {
		t.Fatal("no live panel")
	}
	if p.Live.IdleFor() != 15*time.Minute || p.Live.WindowFor() != DefaultLiveWindow {
		t.Fatalf("idle %v window %v", p.Live.IdleFor(), p.Live.WindowFor())
	}
	got := strings.Join(p.LiveFieldNames(), ",")
	if got != "session,type,src_ip,user,line,uid" {
		t.Fatalf("fields = %s", got)
	}
	if f := (LiveFields{Key: "k"}).FeedFields(); len(f) != 1 || f[0] != "_msg" {
		t.Fatalf("default feed = %v", f)
	}

	bad := map[string]string{
		"need live":            "{title: x, type: live, query: '*'}",
		"only they take it":    "{title: x, type: logs, query: '*', live: {key: s}}",
		"key must name":        "{title: x, type: live, query: '*', live: {key: 'a b'}}",
		"need type":            "{title: x, type: live, query: '*', live: {key: s, end: done}}",
		"must differ":          "{title: x, type: live, query: '*', live: {key: s, type: t, start: a, end: a}}",
		"from 1m to 24h":       "{title: x, type: live, query: '*', live: {key: s, window: 48h}}",
		"duration such as":     "{title: x, type: live, query: '*', live: {key: s, idle: soon}}",
		"copy is only":         "{title: x, type: live, query: '*', live: {key: s, columns: [{field: a, title: A, copy: true}]}}",
		"must start with":      "{title: x, type: live, query: '*', live: {key: s, columns: [{field: a, title: A, link: 'https://example.com'}]}}",
		"isn't a log field":    "{title: x, type: live, query: '*', live: {key: s, feed: ['a b']}}",
		"two live panels":      "{title: x, type: live, query: '*', live: {key: s}}, {title: x, type: live, query: '*', live: {key: s}}",
		"needs a title":        "{type: live, query: '*', live: {key: s}}",
		"link must start with": "{title: x, type: live, query: '*', link: '//evil.example', live: {key: s}}",
	}
	for want, panels := range bad {
		_, err := Parse([]byte("id: a\ntitle: A\npanels: [" + panels + "]"))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: err = %v", want, err)
		}
	}
}

// Compare, Spark and Tones are optional, and a tone level nobody knows doesn't
// stop a dashboard from loading: the page just shows that value plainly.
func TestCompareSparkAndTones(t *testing.T) {
	d, err := Parse([]byte(`
id: runs
title: Runs
panels:
  - {title: Up, type: stat, query: up, compare: true, spark: true}
  - title: Results
    type: table
    source: logs
    query: '*'
    columns:
      - {field: right, title: "Right?", format: badge, tones: {Right: good, Wrong: bad, Odd: purple}}
`))
	if err != nil {
		t.Fatal(err)
	}
	if p := d.Panels[0]; !p.Compare || !p.Spark {
		t.Errorf("compare/spark lost: %+v", p)
	}
	tones := d.Panels[1].Columns[0].Tones
	if tones["Right"] != "good" || tones["Wrong"] != "bad" || tones["Odd"] != "purple" {
		t.Errorf("tones = %v", tones)
	}
	b, _ := json.Marshal(d.Panels[1].Columns[0])
	if !strings.Contains(string(b), `"tones":{`) {
		t.Errorf("tones not sent to the page: %s", b)
	}
	// Left out, they cost nothing in the JSON.
	plain, err := Parse([]byte("id: p\ntitle: P\npanels: [{title: x, query: up, type: stat}]\n"))
	if err != nil {
		t.Fatal(err)
	}
	b, _ = json.Marshal(plain.Panels[0])
	for _, f := range []string{"compare", "spark", "tones"} {
		if strings.Contains(string(b), f) {
			t.Errorf("%s in %s", f, b)
		}
	}
}
