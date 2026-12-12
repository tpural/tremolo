import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, KeyRound, Monitor, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, can, type Contact, type Scope } from "../lib/api";
import { AssistantTokenForm, describe } from "../components/AssistantTokenForm";
import { ago, goMinutes, until } from "../lib/format";
import { useAlerts, useMe } from "../lib/hooks";
import { btn, Confirm, ErrorNote, field, PageHeader, SectionHeader, skeleton } from "../components/ui";

const input = field;
const button = `${btn.base} ${btn.primary}`;

export function ProfilePage() {
  const me = useMe();
  if (me.error) return <ErrorNote error={me.error} />;
  if (!me.data) return <div className={`${skeleton} h-40 max-w-3xl`} />;
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader
        title={me.data.displayName || me.data.name}
        sub={`${me.data.name} · ${me.data.role}${me.data.teams.length ? ` · ${me.data.teams.join(", ")}` : ""}`}
      />
      <Contacts
        key={JSON.stringify(me.data.contacts)}
        initial={me.data.contacts ?? []}
        displayName={me.data.displayName ?? ""}
        alerts={can(me.data.role, "editor")}
      />
      <Password />
      <Sessions />
      <Tokens />
    </div>
  );
}

/** Contacts is how alerts reach this person: each a channel, their address on it, and a delay. */
function Contacts({ initial, displayName, alerts }: { initial: Contact[]; displayName: string; alerts: boolean }) {
  const client = useQueryClient();
  const channels = useAlerts(alerts).data?.channels ?? [];
  const [name, setName] = useState(displayName);
  const [rows, setRows] = useState(initial.map((c) => ({ ...c, minutes: goMinutes(c.after) })));
  const save = useMutation({
    mutationFn: () =>
      api.updateMe({
        displayName: name,
        contacts: rows.map((r) => ({
          channel: r.channel,
          to: r.to.trim(),
          after: `${r.minutes || 0}m`,
        })),
      }),
    onSuccess: (me) => client.setQueryData(["me"], me),
  });
  const set = (i: number, change: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (i === j ? { ...r, ...change } : r)));
  return (
    <section className="space-y-3">
      <SectionHeader title={alerts ? "Profile and contacts" : "Profile"} />
      <label className="flex items-center gap-3 text-sm">
        <span className="w-28 text-muted">Display name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} className={input} />
      </label>
      {alerts && (
        <>
          <p className="text-sm text-muted">
            When an alert goes to you, directly or through a team, it reaches you through each of these, after its delay, until someone
            acknowledges it. The address is yours on that channel: an email, a phone number, a Home Assistant notify service, an ntfy topic or a
            Slack member ID.
          </p>
          {channels.length === 0 && <p className="text-sm text-warn">There are no notification channels configured yet.</p>}
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select value={r.channel} onChange={(e) => set(i, { channel: e.target.value })} className={input} aria-label="Channel">
                  {[...new Set([r.channel, ...channels])].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  value={r.to}
                  onChange={(e) => set(i, { to: e.target.value })}
                  placeholder="Your address on it"
                  className={`${input} w-64`}
                />
                <span className="text-sm text-muted">after</span>
                <input
                  type="number"
                  min={0}
                  value={r.minutes}
                  onChange={(e) => set(i, { minutes: Number(e.target.value) })}
                  className={`${input} w-20`}
                  aria-label="Minutes"
                />
                <span className="text-sm text-muted">min</span>
                <button
                  type="button"
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                  className="text-muted hover:text-bad"
                  title="Remove"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            {channels.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setRows([
                    ...rows,
                    {
                      channel: channels[0]!,
                      to: "",
                      after: "0s",
                      minutes: rows.length ? 10 : 0,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 text-sm text-accent"
              >
                <Plus className="size-4" /> Add a contact
              </button>
            )}
          </div>
        </>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </button>
        {save.isSuccess && <span className="text-sm text-good">Saved.</span>}
        {save.error && <span className="text-sm text-bad">{save.error.message}</span>}
      </div>
    </section>
  );
}

function Password() {
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const change = useMutation({
    mutationFn: () => api.changePassword(old, next),
    onSuccess: () => {
      setOld("");
      setNext("");
    },
  });
  return (
    <section className="space-y-3">
      <SectionHeader title="Password" />
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <input
          type="password"
          autoComplete="current-password"
          placeholder="Current"
          value={old}
          onChange={(e) => setOld(e.target.value)}
          className={input}
        />
        <input
          type="password"
          autoComplete="new-password"
          placeholder="New, 8 or more characters"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={input}
        />
        <button type="submit" className={button} disabled={change.isPending || !old || next.length < 8}>
          Change
        </button>
        {change.isSuccess && <span className="text-sm text-good">Changed. Other sign-ins have ended.</span>}
        {change.error && <span className="text-sm text-bad">{change.error.message}</span>}
      </form>
    </section>
  );
}

/** Tokens are for scripts: send one as "Authorization: Bearer …". */
/** browser names a user agent briefly, e.g. "Firefox on Linux". */
export function browser(agent = "") {
  const name = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : /curl|Go-http|python/i.test(agent)
            ? "A script"
            : "A browser";
  const os = /iPhone|iPad/.test(agent)
    ? "iOS"
    : /Android/.test(agent)
      ? "Android"
      : /Mac OS X/.test(agent)
        ? "macOS"
        : /Windows/.test(agent)
          ? "Windows"
          : /Linux/.test(agent)
            ? "Linux"
            : "";
  return os ? `${name} on ${os}` : name;
}

/** Sessions lists where you're signed in, so you can sign out somewhere you left a browser open. */
function Sessions() {
  const client = useQueryClient();
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: ({ signal }) => api.sessions(signal),
  });
  const end = useMutation({
    mutationFn: api.endSession,
    onSuccess: () => client.invalidateQueries({ queryKey: ["sessions"] }),
  });
  return (
    <section className="space-y-3">
      <SectionHeader title="Where you're signed in" />
      <ul className="divide-y divide-line/60 rounded-xl border border-line bg-panel">
        {(sessions.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm">
            <Monitor className="size-4 text-muted" />
            <span className="font-medium">{browser(s.agent)}</span>
            {s.address && <span className="font-mono text-xs text-muted">{s.address}</span>}
            <span className="text-xs text-muted">
              signed in {ago(s.created)} ago
              {s.current ? "" : `, last seen ${ago(s.lastSeen)} ago`}
            </span>
            {s.current ? (
              <span className="ml-auto text-xs text-good">this browser</span>
            ) : (
              <button type="button" className="ml-auto text-xs text-bad" onClick={() => end.mutate(s.id)}>
                Sign out
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tokens() {
  const client = useQueryClient();
  const tokens = useQuery({
    queryKey: ["tokens"],
    queryFn: ({ signal }) => api.tokens(signal),
  });
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [assistant, setAssistant] = useState(false);
  const done = (r: { secret: string }) => {
    setSecret(r.secret);
    setName("");
    setAssistant(false);
    client.invalidateQueries({ queryKey: ["tokens"] });
  };
  const create = useMutation({
    mutationFn: () => api.createToken(name),
    onSuccess: done,
  });
  const createAssistant = useMutation({
    mutationFn: (v: { name: string; scope: Scope; expires?: string }) => api.createToken(v.name, v.scope, v.expires),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: api.deleteToken,
    onSuccess: () => client.invalidateQueries({ queryKey: ["tokens"] }),
  });
  return (
    <section className="space-y-3">
      <SectionHeader
        title="API tokens"
        actions={
          !assistant && (
            <button type="button" className={`${btn.base} ${btn.secondary} ${btn.sm}`} onClick={() => setAssistant(true)}>
              <Bot className="size-3.5" /> New assistant token
            </button>
          )
        }
      />
      <p className="text-sm text-muted">
        Send one as <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>. A personal token can do what you can; an
        assistant token only what you pick.
      </p>
      {secret && (
        <p className="rounded-md border border-accent/50 bg-accent/5 p-2 text-sm">
          Copy it now; it won't be shown again: <code className="font-mono break-all select-all">{secret}</code>
        </p>
      )}
      {assistant && (
        <AssistantTokenForm
          onCreate={(n, scope, expires) => createAssistant.mutate({ name: n, scope, expires })}
          pending={createAssistant.isPending}
          error={createAssistant.error}
        />
      )}
      <ul className="divide-y divide-line/60 rounded-xl border border-line bg-panel">
        {(tokens.data ?? []).map((t) => {
          const expired = t.expires && new Date(t.expires).getTime() <= Date.now();
          return (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm">
              {t.scope ? <Bot className="size-4 text-accent" /> : <KeyRound className="size-4 text-muted" />}
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted">
                made {ago(t.created)} ago
                {t.lastUsed ? `, used ${ago(t.lastUsed)} ago` : ", never used"}
                {t.expires && (expired ? ", expired" : `, expires in ${until(t.expires)}`)}
              </span>
              <span className="ml-auto">
                <Confirm label="Delete" ask={`Delete ${t.name}? Anything using it stops working`} onConfirm={() => remove.mutate(t.id)} />
              </span>
              {t.scope && <p className="w-full pl-7 text-xs text-muted">Can: {describe(t.scope)}</p>}
            </li>
          );
        })}
        {tokens.data?.length === 0 && <li className="px-3 py-2 text-sm text-muted">No tokens.</li>}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="What it's for" maxLength={100} className={input} />
        <button type="submit" className={button} disabled={!name.trim() || create.isPending}>
          Create personal token
        </button>
        {create.error && <span className="text-sm text-bad">{create.error.message}</span>}
      </form>
    </section>
  );
}
