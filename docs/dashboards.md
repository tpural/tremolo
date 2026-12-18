# Dashboards

A dashboard is a YAML file of panels. Add your own through the chart:

```yaml
dashboards:
  my-app.yaml: |
    id: my-app
    title: My app
    group: Services
    panels:
      - title: Requests per second
        query: sum by (code) (rate(http_requests_total{namespace="my-app"}[5m]))
        legend: "{{code}}"
        width: 8
      - title: Error rate
        type: stat
        query: sum(rate(http_requests_total{code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))
        unit: percentunit
        warn: 0.01
        bad: 0.05
        width: 4
      - title: Errors
        type: logs
        query: 'k8s.namespace.name:"my-app" error'
        width: 12
```

| Panel key | Meaning |
|---|---|
| `type` | `timeseries` (default), `stat`, `table`, `logs` or `terminal` |
| `query` | MetricsQL/PromQL, or LogsQL for `logs` and `terminal` panels. Variables such as `$host` are filled in (see below). |
| `legend` | Series name template, e.g. `{{pod}}` |
| `unit` | `short`, `percent`, `percentunit`, `bytes`, `bytes/s`, `seconds`, `ms`, `celsius` |
| `width` | Columns out of 12 (default 6) |
| `stack` | Stack timeseries areas |
| `warn` / `bad` | Thresholds that color `stat` and `table` values |
| `terminal` | For `terminal` panels: the log fields to draw (below) |
| `link` | For `logs` panels: an "open" link on each line, built from its fields, e.g. `?session={session}`. It must start with `?` or `/` |

A dashboard with the same `id` as a built-in replaces it.

## Variables

A dashboard can list `variables`. Each is taken from the page's address: with `variables: [session]`,
`/d/my-dashboard?session=ab12` fills `$session` in every query with `ab12` (quoted safely). The page
shows a box per variable to set it, and a panel whose query uses an empty variable asks for one
instead of running. Host pages fill `$host` themselves.

A logs panel with `link: "?session={session}"` puts an "open" link on each line that sets the
variable from that line, so a list of sessions on the same page opens each one in the panels below.

## Terminal panels

A `terminal` panel draws log lines as a terminal session, oldest first. Each line that has a command
field shows as a prompt and the command, with its output underneath and an optional note beside it.
Every other line shows dimmed as a `#` comment, so events between commands stay in place. Text is
always shown as text. Times are local, as in the logs list. Outputs longer than 14 lines start
folded to their first 12, with a button to show the rest. A panel reads at most 500 lines of its
time range; when it hits that, a first line says so: narrow the range or the query. Pin the query to
one session with a variable, as below (an empty `$session` becomes `""`).

```yaml
      - title: Session
        type: terminal
        query: 'service.name:=shell session:="$session"'
        width: 12
        terminal:
          prompt: prompt    # the defaults: prompt, line and output
          command: line
          output: output
          note: answer      # optional; no note by default
```
