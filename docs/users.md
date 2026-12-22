# Users and teams

tremolo has its own accounts. Everyone signs in to see anything; what they can change depends on
their role.

| Role | Can |
|---|---|
| viewer | see the Observe pages: hosts, logs, traces, frontend, agent runs, and dashboards |
| editor | also see alerts, investigations, runbooks, maintenance and storage; acknowledge, take, forward and annotate alerts, silence, set maintenance and run rules |
| admin | also manage users and teams |

## The first admin

A new tremolo has no users. The first person to open it creates the admin account, choosing its
name and password, and is signed in; after that the setup page is gone. Add everyone else under
**Users and teams**. No password is ever generated or written to a log.

Setup is open to whoever reaches a new tremolo first, so set it up before exposing it. To create the
admin without the setup page, for example in automation, set `$TREMOLO_ADMIN_PASSWORD` (the
chart's `auth.adminPasswordSecret`): the first start then creates a user named `admin` with that
password.

Users are kept in tremolo's database in `--data-dir`; without one they're lost on restart and
setup runs again.

If every admin is locked out, set `$TREMOLO_ADMIN_PASSWORD` and start tremolo once with
`--reset-admin` (the chart's `auth.resetAdmin` with `auth.adminPasswordSecret`). It makes the user
`admin` an admin again with that password, and ends its sessions. Remove the flag afterwards.

## Guests

To show friends the homelab without an account each, set `$TREMOLO_GUEST_PASSWORD` (the chart's
`auth.guest.passwordSecret`). Guests sign in with just that password, from **Sign in as a guest**,
and see the dashboards, except hidden ones (those of the hosts and overview pages), read-only.
They can only run the queries of those dashboards' panels: the server fills each one in from the
dashboard's file, with the page's variables quoted, and refuses any other. Hosts, logs, traces,
alerts, investigations, runbooks, maintenance, storage, agent controls and settings are not part
of the guest view. Guests can't make tokens or change anything. The server refuses every other
route for them, not just the UI. They can look up which country an address is in, from the
database in tremolo's image.

Changing the password signs every guest out. Ten wrong passwords in a minute, from anyone, pause
guest sign-in for a minute. Guest sign-ins, and failed ones, are in **Activity**.

To share it publicly, run with `--guest-listen` (the chart does, on port 8081, behind the
`tremolo-guest` Service) and point the public hostname only there. That listener only serves
guests: it ignores API tokens and account sessions, and refuses signing in with an account, setup
and acknowledge links. So nobody can try an account's password from the internet.

## Activity

**Activity** (under Configure, for admins) is the audit log: sign-ins (and failed ones), changes to users, teams
and tokens, and every acknowledge, take, forward, note, silence and maintenance window, with who
did it. Filter it by person or by token. It's kept for `--history-retention` (a year by default).

Your profile lists where you're signed in (browser, address, when it was last used) and lets you
sign any of them out. Admins can sign a user out everywhere from **Users and teams**.

Passwords are stored as bcrypt hashes, sessions and API tokens as SHA-256 hashes. A sign-in lasts
30 days; changing or resetting a password ends that user's sessions. Five wrong passwords in a
minute lock that name for a minute.

## Contacts

Each person sets on their profile how alerts reach them: a channel from the
[alerts config](alerts.md#people-and-teams), their address on it, and how long after an alert reaches
them to use it. For example: a push to their phone at once, a text message after 10 minutes.

## Teams

Admins make teams of users. An alert sent to a team reaches each member through their contacts, or,
if the team names its own channels or escalations, goes there instead. Name a team in a rule's
`notify`, a severity default or an escalation step, or forward an alert to it. **Mine** on the Alerts
page shows alerts assigned to you or your teams, or on their way to you.

## API tokens

For scripts, make a token on your profile and send it as `Authorization: Bearer tremolo_…`. A
personal token acts as you, with your role. Every token is shown only once.

### Assistant tokens

For an AI assistant or any tool you don't want acting as you, make an **assistant token** and pick
what it may do:

- **Data, by label.** For metrics, logs and traces each: nothing, everything, or only data matching
  filters. Presets fill in each signal's label name for you: `namespace=angelorooms` reads
  `{k8s_namespace_name="angelorooms"}` metrics, `k8s.namespace.name:="angelorooms"` logs and spans
  with `resource_attr:k8s.namespace.name` = angelorooms. **Service**, **Host** and **Browser app**
  work the same way, or write a custom selector per signal (a MetricsQL series selector, a LogsQL
  filter). Several filters are joined with OR.
- **Everything else**, one by one: seeing alerts, runbooks, hosts, dashboards and storage; and the
  writes: noting how an alert was fixed, acknowledging alerts, silencing, maintenance and editing
  runbooks.
- **Expiry**: 30 days, 90 days, a year or never.
- **Look-back**: how far back its queries may look, from 1 day up to the chart's
  `query.assistant.maxRange` (7 days by default). A longer query is refused with why, so the
  assistant narrows it. `GET /api/me` returns the token's `limits`.

tremolo enforces the filters on the server: each query to VictoriaMetrics or VictoriaLogs gets the
token's filters as `extra_filters`, replacing any the caller sent, so no query (`or`, `union`,
`join`) reaches other data. VictoriaTraces' Jaeger API can't be filtered, so a token that reads only
some traces queries spans (`/api/traces/query`) and fetches a trace by id, which is found only when
all its spans match.

An assistant token never does more than your own role allows, and can't see or change users,
tokens, teams or the audit log. Anything not listed above is refused, including any route added
later until it's given a capability. `GET /api/me` shows the token's scope, so an assistant can
tell what it may do. Changes made with any token show in the audit log as "via token <name>".

Sign-in through an identity provider (OIDC) or a trusted proxy header is planned; local accounts
keep working alongside them.
