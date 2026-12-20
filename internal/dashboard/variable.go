package dashboard

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
)

// Variable is filled in by the page's address. Written as only a name, it
// takes any text, put safely inside a quoted string of a query. With Choices
// it takes one of them by name, and its query is put in as it's written.
type Variable struct {
	Name string `json:"name"`
	// Title is the label beside the list of choices (default: the name).
	Title string `json:"title,omitempty"`
	// Choices are what can be picked. The first is the default.
	Choices []Choice `json:"choices,omitempty"`
}

// Choice is one value of a variable.
type Choice struct {
	// Name is the choice in the page's address, e.g. "errors".
	Name  string `json:"name"`
	Title string `json:"title"`
	// Query is the part of a query that $variable stands for.
	Query string `json:"query"`
}

type plainVariable Variable // without the methods below

// UnmarshalJSON takes a name or a variable with choices.
func (v *Variable) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '"' {
		*v = Variable{}
		return json.Unmarshal(b, &v.Name)
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	return dec.Decode((*plainVariable)(v))
}

// MarshalJSON writes a variable that takes any text as only its name.
func (v Variable) MarshalJSON() ([]byte, error) {
	if len(v.Choices) == 0 {
		return json.Marshal(v.Name)
	}
	return json.Marshal(plainVariable(v))
}

// Pick returns the choice with a name, or the default when there's none.
func (v Variable) Pick(name string) Choice {
	if i := slices.IndexFunc(v.Choices, func(c Choice) bool { return c.Name == name }); i >= 0 {
		return v.Choices[i]
	}
	return v.Choices[0]
}

// Fill fills the dashboard's variables into a query the way the page does,
// given their values in the page's address. It also lists the ones the query
// uses that are empty.
func (d Dashboard) Fill(query string, value func(name string) string) (string, []string) {
	text := map[string]string{}
	for _, v := range d.Variables {
		if len(v.Choices) == 0 {
			text[v.Name] = value(v.Name)
			continue
		}
		query = varRef.ReplaceAllStringFunc(query, func(m string) string {
			if m[1:] != v.Name {
				return m
			}
			return v.Pick(value(v.Name)).Query
		})
	}
	return Substitute(query, text)
}

var (
	variableName = regexp.MustCompile(`^[a-zA-Z]\w*$`)
	choiceName   = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`)
)

func checkVariables(vars []Variable) []error {
	var errs []error
	seen := map[string]bool{}
	for _, v := range vars {
		if len(v.Choices) == 0 {
			if v.Title != "" {
				errs = append(errs, fmt.Errorf("variable %q: a title goes with choices", v.Name))
			}
			if v.Name == "" {
				errs = append(errs, errors.New("a variable has no name"))
			}
		} else {
			errs = append(errs, checkChoices(v)...)
			if seen[v.Name] {
				errs = append(errs, fmt.Errorf("variable %q is listed twice", v.Name))
			}
		}
		seen[v.Name] = true
	}
	return errs
}

func checkChoices(v Variable) []error {
	var errs []error
	if !variableName.MatchString(v.Name) || v.Name == "range" {
		errs = append(errs, fmt.Errorf("variable %q: the name must be letters, digits and _, and not \"range\"", v.Name))
	}
	seen := map[string]bool{}
	for _, c := range v.Choices {
		switch {
		case !choiceName.MatchString(c.Name):
			errs = append(errs, fmt.Errorf("variable %q: choice name %q must be lowercase letters, digits, - and _", v.Name, c.Name))
		case seen[c.Name]:
			errs = append(errs, fmt.Errorf("variable %q has two choices named %q", v.Name, c.Name))
		case c.Title == "" || c.Query == "":
			errs = append(errs, fmt.Errorf("variable %q: choice %q needs a title and a query", v.Name, c.Name))
		case varRef.MatchString(c.Query):
			errs = append(errs, fmt.Errorf("variable %q: choice %q can't use other variables", v.Name, c.Name))
		}
		seen[c.Name] = true
	}
	return errs
}
