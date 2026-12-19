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
| `type` | `timeseries` (default), `stat`, `table`, `logs`, `terminal`, `countries` or `summary` |
| `query` | MetricsQL/PromQL, or LogsQL for `logs`, `terminal`, `countries` and `summary` panels. Variables such as `$host` are filled in (see below). |
| `legend` | Series name template, e.g. `{{pod}}`. For `countries` panels, what a line is, e.g. `connections` |
| `unit` | `short`, `percent`, `percentunit`, `bytes`, `bytes/s`, `seconds`, `ms`, `celsius` |
| `width` | Columns out of 12 (default 6) |
| `stack` | Stack timeseries areas |
| `warn` / `bad` | Thresholds that color `stat` and `table` values |
| `terminal` | For `terminal` panels: the log fields to draw (below) |
| `field` | For `countries` panels: the log field holding an IP address |
| `prompt` | For `summary` panels: what the reader wants to know |
| `link` | For `logs` and `countries` panels: an "open" link on each line, built from its fields, e.g. `?session={session}`. It must start with `?` or `/` |

A dashboard with the same `id` as a built-in replaces it.

## Variables

A dashboard can list `variables`. Each is taken from the page's address: with `variables: [session]`,
`/d/my-dashboard?session=ab12` fills `$session` in every query with `ab12` (quoted safely). The page
shows a box per variable to set it, and a panel whose query uses an empty variable asks for one
instead of running. Host pages fill `$host` themselves.

A logs panel with `link: "?session={session}"` puts an "open" link on each line that sets the
variable from that line, so a list of sessions on the same page opens each one in the panels below.
Links keep the page's time range.

## Countries panels

A `countries` panel maps where IP addresses are registered: each country is shaded by how many
different addresses its lines came from, beside a list of every country that opens to show its
addresses and how many lines each has. It counts the 2,000 busiest addresses in the time range.

```yaml
      - title: Where visitors connect from
        type: countries
        query: 'service.name:=shell type:=session_start'
        field: src_ip
        link: "?ip={src_ip}"   # optional
        width: 12
```

An address's country is where it's registered, not proof of where a person is: VPNs, Tor and rented
servers show up as the country they're in. Lookups use a database in tremolo's image
([DB-IP](https://db-ip.com) lite, CC BY 4.0), so no address is sent anywhere. It's as new as the
release; `--country-db` points to another one in MaxMind's format.

## Summary panels

A `summary` panel has an AI model of yours write a short note on what its log lines show: a headline,
a few sentences and some details. It's off until `--llm-url` (an OpenAI-compatible server, such as
llama-swap) and `--llm-model` are set (`summaries.url` and `summaries.model` in the chart).

```yaml
      - title: What happened
        type: summary
        query: 'service.name:=shell type:=command | fields _time, user, line, output'
        prompt: Who did what, and anything unusual.
        width: 12
```

- The model reads the newest 400 lines of the page's time range, or fewer if they're long. Use
  `fields` to leave out what it doesn't need.
- A note is kept until its lines change, and is rewritten at most every 10 minutes while someone has
  the page open. Notes are in memory: after a restart the next visit writes them again.
- Opening the page as an editor or admin starts one, which can wake a sleeping GPU. Viewers and
  guests only see notes already written.
- The lines can hold text written by attackers. The model has no tools and can only return the
  note, shown as plain text, but such text can still make a note wrong. Check it against the lines.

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
