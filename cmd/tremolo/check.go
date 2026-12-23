package main

import (
	"errors"
	"flag"
	"fmt"
	"io"

	"github.com/tpural/tremolo/internal/alerts"
	"github.com/tpural/tremolo/internal/dashboard"
)

// check loads alert rules and dashboards the way the server does and says what
// wouldn't load, so a config can be tested before it's deployed: a dashboard
// that doesn't parse stops tremolo from starting.
//
//	tremolo check --rules-dir rules/ --dashboards dashboards/
func check(args []string, out io.Writer) error {
	fset := flag.NewFlagSet("tremolo check", flag.ContinueOnError)
	fset.SetOutput(out)
	rulesDir := fset.String("rules-dir", "", "directory of alert rules (.star files) to check")
	dashboards := fset.String("dashboards", "", "directory of dashboards (YAML) to check")
	if err := fset.Parse(args); err != nil {
		return err
	}
	if *rulesDir == "" && *dashboards == "" {
		return errors.New("check: give --rules-dir, --dashboards or both")
	}
	var errs []error
	if *rulesDir != "" {
		rules, err := alerts.LoadRules(*rulesDir, nil)
		if err != nil {
			errs = append(errs, fmt.Errorf("rules: %w", err))
		} else {
			_, _ = fmt.Fprintf(out, "rules: %d load, built-ins included\n", len(rules))
		}
	}
	if *dashboards != "" {
		store, err := dashboard.Load(*dashboards)
		if err != nil {
			errs = append(errs, fmt.Errorf("dashboards: %w", err))
		} else {
			_, _ = fmt.Fprintf(out, "dashboards: %d load, built-ins included\n", len(store.List()))
		}
	}
	return errors.Join(errs...)
}
