package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, dir, name, text string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestCheck(t *testing.T) {
	rules, boards := t.TempDir(), t.TempDir()
	write(t, rules, "mine.star", "def check(now):\n    return ok()\n")
	write(t, boards, "mine.yaml", "id: mine\ntitle: Mine\npanels:\n  - title: Up\n    query: up\n")
	var out strings.Builder
	if err := check([]string{"--rules-dir", rules, "--dashboards", boards}, &out); err != nil {
		t.Fatalf("%v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "rules: ") || !strings.Contains(out.String(), "dashboards: ") {
		t.Errorf("out = %q", out.String())
	}

	write(t, rules, "broken.star", "def check(now)\n")
	write(t, boards, "broken.yaml", "id: [\n")
	err := check([]string{"--rules-dir", rules, "--dashboards", boards}, &out)
	if err == nil || !strings.Contains(err.Error(), "rules:") || !strings.Contains(err.Error(), "dashboards:") {
		t.Errorf("err = %v", err)
	}
	if check(nil, &out) == nil {
		t.Error("no directories should be an error")
	}
}
