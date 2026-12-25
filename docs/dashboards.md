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
| `type` | `timeseries` (default), `stat`, `table`, `logs`, `terminal`, `countries`, `graph`, `summary`, `status` or `live` |
| `help` | What the panel shows and how to read it, behind a (?) button by the title (written out under the title when the panel fills the screen, or has no title) |
| `empty` | What to say instead of "No data" |
| `query` | MetricsQL/PromQL, or LogsQL for `logs`, `terminal`, `countries`, `graph`, `summary` and `live` panels and with `source: logs`. Variables such as `$host` are filled in (see below). |
| `source` | For `timeseries`, `stat` and `table` panels: `metrics` (default) or `logs` (below) |
| `columns` | With `source: logs`: the fields a `stat` or `table` shows (below) |
| `checks` | For `status` panels: what to check, instead of `query` (below) |
| `legend` | Series name template, e.g. `{{pod}}`. For `countries` panels, what a line is, e.g. `connections` |
| `unit` | `short`, `percent`, `percentunit`, `bytes`, `bytes/s`, `seconds`, `ms`, `celsius` |
| `width` | Columns out of 12 (default 6) |
| `stack` | Stack timeseries areas |
| `warn` / `bad` | Thresholds that color `stat` and `table` values |
| `compare` | For `stat` panels: each number's change from the period of the same length just before the range ("up 12% vs previous 7d"). From metrics it's the query at the start of the range ("vs 7d ago"), which is the period before for queries over `$__range` |
| `spark` | For `stat` panels from metrics: a small line of each value over the range, for its shape |
| `terminal` | For `terminal` panels: the log fields to draw (below) |
| `field` | For `countries` panels: the log field holding an IP address |
| `graph` | For `graph` panels: the log fields to draw (below) |
| `prompt` | For `summary` panels: what the reader wants to know |
| `live` | For `live` panels: how to read lines as they arrive (below) |
| `link` | For `logs`, `countries`, `graph` and `live` panels: an "open" link on each line (address, dot), built from its fields, e.g. `?session={session}`. It must start with `?` or `/` |

A dashboard with the same `id` as a built-in replaces it.

`range: 7d` at the top of a dashboard is the time range it opens with (default `1h`); a range in the
page's address wins.

## Sections

`sections` group panels under a heading, after the dashboard's own `panels`. A `collapsed` section
starts closed and loads nothing until it's opened. Its `id` lets a status check link to it, which
opens it.

```yaml
sections:
  - title: Health
    id: health          # optional
    help: How the collector is coping.
    collapsed: true
    panels: [...]
```

## A page about one thing

With `detail`, a dashboard is two pages: an overview, and a page about one thing (a session, an
address) that replaces it while a variable has a value. The value is the page's title, with a link
back. Link to it from any panel with `link: "?session={session}"`; the overview also gets a box to
open one by typing it.

```yaml
variables: [session]
panels: [...]           # the overview
detail:
  variable: session
  label: Find a session # the box on the overview
  back: All sessions    # the link back
  panels: [...]         # and sections, as above, using $session
```

## Numbers, tables and bars from logs

`source: logs` makes a panel's `query` LogsQL over the page's time range:

- `timeseries` counts matching lines as bars. The query must be a filter, without pipes.
- `stat` shows `columns` of the first row side by side, usually from a `stats` pipe.
- `table` shows a row per result, in the query's order, at most 200. Past that it says so above the table, with how many there are in all. On phones rows stack.
- Some words can't name a field in LogsQL, because VictoriaLogs reads them as part of the query: `stats ... as group` fails, so call it `grp` or `team`.

```yaml
      - title: Who signed in
        type: table
        source: logs
        empty: Nobody signed in during this time.
        query: 'service.name:=shell type:=login | stats by (src_ip) count() logins, max(_time) last | sort by (last desc)'
        columns:
          - {field: src_ip, title: Address, link: "?ip={src_ip}"}
          - {field: src_ip, title: Country, format: country}
          - {field: last, title: Last seen, format: time}
          - {field: logins, title: Logins, format: short, warn: 10, bad: 50}
```

| Column key | Meaning |
|---|---|
| `field`, `title` | The row's field, and its heading |
| `format` | `text` (default), `time`, `country` (of an IP address), `badge`, `tags` (a list split at ` · `, each item a chip), `bar` (a number with a bar sized against the column's largest), or any `unit` |
| `link` | Makes the value a link, as a panel's `link` |
| `copy` | On a table, adds buttons that copy a value or the whole column |
| `highlight` | The values a `badge` or `tags` item makes stand out |
| `tones` | Puts `badge` or `tags` values on the status scale, with its colour and icon: `{Right: good, Wrong: bad}`. Levels are `bad`, `warn`, `good`, `info`, `sleep` and `unknown`; any other level, or a value it doesn't name, stays plain. Wins over `highlight` |
| `warn` / `bad` | Thresholds that color the value |

In a `{...}` column, quote a title with `?`, `:` or `,` in it (`title: "Right?"`): unquoted, the YAML doesn't parse, and a dashboard that doesn't parse stops tremolo from starting. `tremolo check` finds it first.

Values are always shown as text.

## Status panels

A `status` panel answers "is anything wrong?": one quiet line when every check is fine, and a
colored box for each that isn't.

```yaml
      - type: status
        width: 12
        checks:
          - title: The collector is silent   # the problem
            ok: collector reporting          # said when there's none
            query: 'max(up{job="collector"}) or vector(0)'
            below: 1
            problem: No data for 5 minutes. Check the collector.
          - title: Jobs failed
            source: logs
            query: 'service.name:=jobs status:=failed'
            above: 0
            level: warn                      # or bad, the default
            problem: "{value} jobs failed."
            link: "#health"                  # a section's id, or a page
```

A check is a problem when its number is under `below` or over `above`. From metrics the number is
the query's first value (0 without one). From logs it's how many lines match in the page's time
range, up to 500, and the newest line is shown; add `_time:10m` to the query to look at less.

## Variables

A dashboard can list `variables`. Each is taken from the page's address: with `variables: [session]`,
`/d/my-dashboard?session=ab12` fills `$session` in every query with `ab12` (quoted safely). The page
shows a box per variable to set it, and a panel whose query uses an empty variable asks for one
instead of running. Host pages fill `$host` themselves.

With `choices`, a variable is a list to pick from instead of a box:

```yaml
variables:
  - session                 # takes any text, as above
  - name: level
    title: Show             # the label (default: the name)
    choices:
      - {name: all, title: Everything, query: "*"}
      - {name: errors, title: Only errors, query: 'level:in(error, fatal)'}
panels:
  - title: Log lines by service
    type: table
    source: logs
    query: 'service.name:* $level | stats by (service.name) count() lines'
    columns: [...]
```

- `$level` becomes the choice's `query`, exactly as written, so it goes outside quotes. It can be
  any part of a query, but can't use other variables.
- The first choice is the default, so the panels load right away.
- Only a choice's name is in the page's address (`?level=errors`), never its query. An unknown name
  means the default.
- The list shows on pages with a panel that uses the variable. Links in panels to the same
  dashboard keep the choice, so it's still there after looking at one thing and going back.
- A `summary` panel that uses the variable gets a note of its own for each choice.

`$__range` is always there: the page's time range, e.g. `604800s`, as in
`sum(increase(errors_total[$__range]))`.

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

## Graph panels

A `graph` panel draws which things belong together. Each log line is a link between two of them, so
something else has to work the links out and log them, such as a scheduled job. Links with the same
`group` form one cluster under the group's name. Pointing at a dot shows what it's linked to, and
pointing at a line shows why.

```yaml
      - title: Services that call each other
        type: graph
        query: 'service.name:=service-map type:=call'
        link: "/d/service?name={id}"   # optional: each dot links here, {id} being its value
        width: 12
        graph:
          from: caller      # the two ends
          to: callee
          group: team       # links with the same value are drawn together
          note: purpose     # optional: a line about the group
          label: endpoints  # optional: what links the two
          weight: share     # optional: 0 to 1, how thick the line is
          total: members    # optional: how many the whole group has; shows "+ N earlier" past those drawn
          countries: false  # true when the ends are IP addresses, to name their countries
```

It reads at most 2,000 links. A group of up to 24 is drawn as a ring with its lines; a bigger one as
dots bunched by country or network, with a filter, and pointing at a dot lights up the ones it is
linked to. When `total` says a group has more than the links in the time range reach, its count says
how many more.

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

- Each summary on a dashboard needs its own title.
- The model reads the newest 400 lines of the page's time range, or fewer if they're long. Use
  `fields` to leave out what it doesn't need.
- A note is kept until its lines change, and is rewritten at most every 10 minutes while someone has
  the page open. Notes are in memory: after a restart the next visit writes them again.
- Opening the page as an editor or admin starts one, which can wake a sleeping GPU. Viewers and
  guests only see notes already written.
- The lines can hold text written by attackers. The model has no tools and can only return the
  note, shown as plain text, but such text can still make a note wrong. Check it against the lines.

## Live panels

A `live` panel shows what's happening now, as log lines arrive: who is connected (lines tied
together by a field such as a session id, opened by one kind of line and closed by another), with
how long each has been connected and how long it's been quiet, beside a feed of the newest lines.
New ones light up briefly; pointing at the panel, focusing it or scrolling a list away from its
newest items pauses it (with a button to jump back), and Pause holds it.

```yaml
      - title: Connected now
        type: live
        width: 12
        query: 'service.name:=ssh-sensor type:in(session_start, session_end, command)'
        link: "?session={session}"   # optional: opens a connection, or a feed line's
        empty: Nobody is connected.
        live:
          key: session               # the field that ties lines into one connection
          type: type                 # optional: the field saying what a line is
          start: session_start       # optional: its value on the line that opens one
          end: session_end           # optional: and on the line that closes one
          idle: 10m                  # a connection quiet this long is gone (default 10m)
          window: 1h                 # how far back to look on opening (default 1h, at most 24h)
          columns:                   # shown for each connection: the newest value of each field
            - {field: src_ip, title: Address}
            - {field: src_ip, title: Country, format: country}
            - {field: line, title: Last command}
          feed: [type, src_ip, line] # what each feed line shows (default _msg)
```

- Without `end`, connections end only by going quiet. A connection whose start line came before
  the window shows "for over" the window.
- The query should be a filter, optionally with pipes that change fields line by line, such as
  `fields`, `copy` or `format`; e.g. `| format if (type:=exec) "<command>" as line` gives two kinds
  of line one field to show. Queries VictoriaLogs can't tail (`stats`, `sort`, …) are polled every
  few seconds instead.
- Columns take the formats of table columns (`text`, `country`, `badge`, `time`, a unit) and
  `link`; not `copy`.
- Each live panel on a dashboard needs its own title. Variables work as in other panels.

The browser names the dashboard and the panel, and tremolo follows the panel's own query: nobody
can stream anything else through it, and an assistant token's scope narrows it as it does every
log query. Everyone watching the same query shares one tail of VictoriaLogs, which keeps up to 200
connections and the newest 100 lines for whoever opens the page next. Only the fields the panel
shows are sent, each cut to 300 characters, and they're always drawn as text, with control
characters and characters that are invisible or reorder text written as escapes such as `\x1b` or
`\u202e`, as in every other panel. At most 50 lines a second are sent; past that the panel
says how many it skipped, though connections still follow every line.

Streams are limited to 64 at once, 4 per person or token, 16 for all guests together and 2 per guest
address. Raw tails (`/api/logs/tail`, the Logs page's Live) count against the same limits. A stream ends after 30 minutes and the browser opens it again, which checks its sign-in
again; it reconnects on its own, backing off, when the connection drops, and closes when its tab has
been hidden for a minute.

## Terminal panels

A `terminal` panel draws log lines as a terminal session, oldest first. Each line that has a command
field shows as a prompt and the command, with its output underneath and an optional note beside it.
Every other line shows dimmed as a `#` comment (or in the warning color, if its severity is warn or worse), so events between commands stay in place. Text is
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
          group: session    # optional: lines with the same value go together, as "Session 1 of 3"
          duration: ms      # optional: the field with how many ms a command ran. Shows the pause
                            # before each command ("+5s") and the time between groups
```
