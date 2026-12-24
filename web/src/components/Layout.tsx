import {
  Bell,
  BellRing,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode,
  History,
  CircleUser,
  Database,
  Globe,
  House,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  ScanSearch,
  Monitor,
  Moon,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Sun,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, can, type Role } from "../lib/api";
import { ErrorBoundary } from "./ErrorBoundary";
import { useAlerts, useDashboards, useFrontendApps, useHosts, useMe, useRange, useRunbookProposals, useTheme, useVersion } from "../lib/hooks";
import { setPaused, isPaused } from "../lib/live";
import type { JumpItem } from "../lib/palette";
import { lastWords, LONG, RANGES, usesRange } from "../lib/time";
import { Palette, SHORTCUT, usePaletteKey } from "./Palette";
import { Refresh } from "./Refresh";
import { ThemeContext } from "./theme";
import { badge as badgeClass, badgeTone, btn, field, fieldSm, NotFound, seg } from "./ui";

function navClass({ isActive }: { isActive: boolean }) {
  return `flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors ${isActive ? "bg-panel-2 text-fg font-medium [&>svg]:text-accent" : "text-muted hover:bg-panel-2/60 hover:text-fg"}`;
}

/** guestPage reports whether a guest may open a page: only dashboards. The home page sends them to the first. */
export function guestPage(pathname: string) {
  return pathname === "/" || /^\/d(\/[^/]+)?\/?$/.test(pathname);
}

/** viewerPage reports whether a viewer may open a page: Home, Infrastructure and Explore pages, dashboards and their profile. */
export function viewerPage(pathname: string) {
  return (
    pathname === "/" ||
    /^\/(hosts|d|traces|frontend)\/[^/]+\/?$/.test(pathname) ||
    /^\/agents\/runs(\/[^/]+)?\/?$/.test(pathname) ||
    /^\/(logs|traces|frontend|profile|hosts|d)\/?$/.test(pathname)
  );
}

/** pageFor is whether role may open a page; editors and admins may open any. */
export function pageFor(role: Role | undefined, pathname: string) {
  if (role === "guest") return guestPage(pathname);
  if (role === "viewer") return viewerPage(pathname);
  return true;
}

/** GuestHome sends a guest to the first dashboard: dashboards are all a guest sees. */
function GuestHome({ first, loading }: { first?: string; loading: boolean }) {
  if (first) return <Navigate to={`/d/${encodeURIComponent(first)}`} replace />;
  return loading ? null : <p className="text-muted">There's nothing to see here yet.</p>;
}

/** Layout is the signed-in app: everything but signing in and ack links. */
export function Layout() {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return null;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <App />;
}

function UserMenu() {
  const me = useMe();
  const client = useQueryClient();
  const navigate = useNavigate();
  const logout = useMutation({
    mutationFn: api.logout,
    onSettled: () => {
      client.clear();
      navigate("/login", { replace: true });
    },
  });
  const name = me.data?.displayName || me.data?.name;
  return (
    <nav className="flex flex-col gap-0.5">
      {me.data?.role === "guest" ? (
        <p className={navClass({ isActive: false })}>
          <CircleUser className="size-4" /> {name}
        </p>
      ) : (
        <NavLink to="/profile" className={navClass}>
          <CircleUser className="size-4" /> {name}
        </NavLink>
      )}
      <button type="button" onClick={() => logout.mutate()} className={navClass({ isActive: false })}>
        <LogOut className="size-4" /> Sign out
      </button>
    </nav>
  );
}

/** Section is one titled group of the sidebar. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <nav className="flex flex-col gap-0.5" aria-label={title}>
      <p className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted">{title}</p>
      {children}
    </nav>
  );
}

/** Dashboards lists a group of dashboards; long groups start folded. */
function Dashboards({ title, list, keep }: { title: string; list: { id: string; title: string }[]; keep: (to: string) => string }) {
  const loc = useLocation();
  const [open, setOpen] = useState(list.length <= 8 || list.some((d) => loc.pathname === `/d/${d.id}`));
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <nav className="flex flex-col gap-0.5" aria-label={title}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-1 px-3 pb-1 text-left text-xs font-medium uppercase tracking-wide text-muted hover:text-fg"
      >
        <Icon className="size-3" /> {title}
        <span className="ml-auto font-normal normal-case">{list.length}</span>
      </button>
      {open &&
        list.map((d) => (
          <NavLink key={d.id} to={keep(`/d/${d.id}`)} className={navClass}>
            <LayoutDashboard className="size-4" /> {d.title}
          </NavLink>
        ))}
    </nav>
  );
}

function App() {
  const me = useMe();
  const guest = me.data?.role === "guest";
  const dashboards = useDashboards();
  const frontend = useFrontendApps(!guest);
  const theme = useTheme();
  const loc = useLocation();
  // A dashboard can open with its own range, so ask for the list before the range.
  const range = useRange(dashboards.data?.find((d) => loc.pathname === `/d/${d.id}`)?.range);
  const version = useVersion();
  const alerts = useAlerts(me.data?.role !== "viewer" && !guest);
  // Info alerts stay on the Alerts page; only warn and page show in the nav.
  const firing = (alerts.data?.alerts ?? []).filter((a) => a.state === "firing" && !a.silenced && !a.acked && a.severity !== "info");
  const loud = firing.some((a) => a.severity === "page");
  const proposals = useRunbookProposals(!guest).data?.length ?? 0;
  const badge = firing.length > 0 && (
    <span
      className={`ml-auto rounded-full px-1.5 text-xs font-semibold ${loud ? "bg-bad text-white dark:text-bg" : "bg-warn text-white dark:text-bg"}`}
    >
      {firing.length}
    </span>
  );
  const groups = new Map<string, { id: string; title: string }[]>();
  for (const d of dashboards.data ?? []) {
    const g = d.group ?? "Dashboards";
    groups.set(g, [...(groups.get(g) ?? []), d]);
  }
  const editor = can(me.data?.role, "editor");
  const admin = can(me.data?.role, "admin");
  const showRange = usesRange(loc.pathname);
  // Only a range someone picked follows them to other pages, not a dashboard's default.
  const picked = new URLSearchParams(loc.search).get("range");
  const keep = (to: string) => `${to}${picked && (picked !== "1h" || to.startsWith("/d/")) ? `?range=${picked}` : ""}`;
  const ThemeIcon = theme.theme === "dark" ? Moon : theme.theme === "light" ? Sun : Monitor;
  const nextTheme = theme.theme === "system" ? "dark" : theme.theme === "dark" ? "light" : "system";

  const [more, setMore] = useState(false);
  const header = useRef<HTMLElement>(null);
  // Sticky parts of pages sit under the header, whose height changes on phones.
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--header-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setMore(false), [loc.pathname]);
  // Guests look but can't change anything, so say so where they'll see it.
  const readOnly = guest && (
    <span className={`${badgeClass} ${badgeTone.neutral} normal-case tracking-normal`} title="You can look at everything here, but not change it">
      Read-only
    </span>
  );
  const [jumping, setJumping] = useState(false);
  const openJump = useCallback(() => setJumping(true), []);
  const closeJump = useCallback(() => setJumping(false), []);
  usePaletteKey(openJump);
  const role = me.data?.role;
  // Guests see only dashboards, so the jump box offers them nothing else: no hosts, pages or log search.
  const hosts = useHosts(jumping && role !== undefined && !guest);
  const jumpItems = useMemo(() => {
    const v = version.data;
    const pages: [string, string, boolean, string?][] = [
      ["Home", "/", !guest, "overview status everything"],
      ["Hosts", "/hosts", !guest, "nodes servers machines"],
      ["Dashboards", "/d", true, "all list"],
      ["Logs", "/logs", true, "search"],
      ["Traces", "/traces", Boolean(v?.traces), "spans"],
      ["Frontend", "/frontend", !guest && (frontend.data?.length ?? 0) > 0, "browser web vitals"],
      ["Agent runs", "/agents/runs", Boolean(v?.agents && v?.traces), "ai"],
      ["Alerts", "/alerts", Boolean(v?.alerts) && role !== "viewer", "firing"],
      ["Silences", "/alerts/silences", Boolean(v?.alerts) && editor, "alerts mute"],
      ["Alert history", "/alerts/history", Boolean(v?.alerts) && editor, "past resolved"],
      ["Investigations", "/investigations", Boolean(v?.alerts && v?.agents) && role !== "viewer", "agents"],
      ["Runbooks", "/runbooks", Boolean(v?.alerts) && role !== "viewer", "docs"],
      ["Maintenance", "/alerts/maintenance", Boolean(v?.alerts) && editor, "calendar"],
      ["Alert rules", "/rules", Boolean(v?.alerts) && editor, "alert rules starlark"],
      ["Notifications", "/notifications", Boolean(v?.alerts) && editor, "channels routing"],
      ["Agent controls", "/agents", Boolean(v?.alerts && v?.agents) && editor, "pause"],
      ["Users and teams", "/users", admin, "people roles"],
      ["Activity", "/activity", admin, "audit log"],
      ["Storage", "/storage", editor, "disk retention"],
      ["Profile", "/profile", !guest, "password tokens sessions account"],
    ];
    const items: JumpItem[] = pages
      .filter(([, to, show]) => show && pageFor(role, to))
      .map(([label, to, , keywords]) => ({ label, to: keep(to), group: "Pages", keywords }));
    for (const d of dashboards.data ?? []) items.push({ label: d.title, to: keep(`/d/${d.id}`), group: "Dashboards", hint: d.group, keywords: d.description });
    for (const h of guest ? [] : (hosts.data ?? [])) items.push({ label: h.name, to: keep(`/hosts/${encodeURIComponent(h.name)}`), group: "Hosts", hint: h.state });
    items.push(
      { label: isPaused() ? "Resume auto-refresh" : "Pause auto-refresh", group: "Actions", run: () => setPaused(!isPaused()), keywords: "refresh live stop" },
      { label: `Theme: ${nextTheme}`, group: "Actions", run: () => theme.choose(nextTheme), keywords: "dark light system appearance" },
    );
    if (showRange) {
      for (const r of RANGES) items.push({ label: `Time range: ${r.label}`, group: "Actions", run: () => range.set(r.label), keywords: "last range period" });
    }
    return items;
    // keep, range and theme change with the page; these are what the list depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version.data, role, guest, editor, admin, frontend.data, dashboards.data, hosts.data, nextTheme, showRange, picked, jumping]);
  const searchLogs = useCallback(
    (typed: string): JumpItem[] => (typed ? [{ label: `Search logs for “${typed}”`, to: `/logs?q=${encodeURIComponent(typed)}`, group: "Actions" }] : []),
    [],
  );

  // The sidebar follows the jobs: see the state (Home), respond, look at infrastructure,
  // explore raw data, read dashboards, configure. Every item shows only where it applies.
  const home = !guest && (
    <NavLink to="/" end className={navClass}>
      <House className="size-4" /> Home
    </NavLink>
  );
  const respond = version.data?.alerts && me.data?.role !== "viewer" && !guest && (
    <>
      <NavLink to="/alerts" className={navClass}>
        <Bell className="size-4" /> Alerts {badge}
      </NavLink>
      {version.data?.agents && (
        <NavLink to="/investigations" className={navClass}>
          <ScanSearch className="size-4" /> Investigations
        </NavLink>
      )}
      <NavLink to="/runbooks" className={navClass}>
        <BookOpen className="size-4" /> Runbooks
        {proposals > 0 && (
          <span className="ml-auto rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent" title="Agent edits waiting for approval">
            {proposals}
          </span>
        )}
      </NavLink>
    </>
  );
  const infrastructure = !guest && (
    <>
      <NavLink to={keep("/hosts")} className={navClass}>
        <Server className="size-4" /> Hosts
      </NavLink>
      {(frontend.data?.length ?? 0) > 0 && (
        <NavLink to="/frontend" className={navClass}>
          <Globe className="size-4" /> Frontend
        </NavLink>
      )}
      {(editor || admin) && (
        <NavLink to={keep("/storage")} className={navClass}>
          <Database className="size-4" /> Storage
        </NavLink>
      )}
    </>
  );
  const explore = !guest && (
    <>
      <NavLink to={keep("/logs")} className={navClass}>
        <ScrollText className="size-4" /> Logs
      </NavLink>
      {version.data?.traces && (
        <NavLink to={keep("/traces")} className={navClass}>
          <Waypoints className="size-4" /> Traces
        </NavLink>
      )}
      {version.data?.agents && version.data?.traces && (
        <NavLink to="/agents/runs" className={navClass}>
          <Bot className="size-4" /> Agent runs
        </NavLink>
      )}
    </>
  );
  const configure = (editor || admin) && (
    <Section title="Settings">
      {version.data?.alerts && (
        <>
          <NavLink to="/rules" className={navClass}>
            <FileCode className="size-4" /> Alert rules
          </NavLink>
          <NavLink to="/notifications" className={navClass}>
            <BellRing className="size-4" /> Notifications
          </NavLink>
          {version.data?.agents && (
            <NavLink to="/agents" end className={navClass}>
              <ShieldCheck className="size-4" /> Agent controls
            </NavLink>
          )}
        </>
      )}
      {admin && (
        <>
          <NavLink to="/users" className={navClass}>
            <Users className="size-4" /> Users and teams
          </NavLink>
          <NavLink to="/activity" className={navClass}>
            <History className="size-4" /> Activity
          </NavLink>
        </>
      )}
    </Section>
  );
  const dashboardList = (
    <>
      <nav className="flex flex-col gap-0.5" aria-label="Dashboards">
        <NavLink to="/d" end className={navClass}>
          <LayoutGrid className="size-4" /> All dashboards
        </NavLink>
      </nav>
      {[...groups].map(([g, list]) => (
        <Dashboards key={g} title={g} list={list} keep={keep} />
      ))}
    </>
  );
  const bottom = (
    <div className="mt-auto space-y-2">
      <UserMenu />
      <p className="px-3 text-xs text-muted">{version.data?.version}</p>
    </div>
  );

  return (
    <ThemeContext.Provider value={theme.effective}>
      {jumping && <Palette items={jumpItems} onClose={closeJump} extra={guest ? undefined : searchLogs} />}
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-panel px-3 py-4 md:flex">
          <div className="flex items-center gap-2 px-3">
            <img src="/loon-calling.png" alt="" className="h-7" />
            <span className="text-lg font-semibold tracking-tight">tremolo</span>
            {readOnly}
          </div>
          {home && <nav className="flex flex-col gap-0.5" aria-label="Home">{home}</nav>}
          {respond && <Section title="Respond">{respond}</Section>}
          {infrastructure && <Section title="Infrastructure">{infrastructure}</Section>}
          {explore && <Section title="Explore">{explore}</Section>}
          {dashboardList}
          {configure}
          {bottom}
        </aside>
        {more && (
          <div
            className="fixed inset-0 z-40 flex flex-col gap-4 overflow-y-auto bg-panel p-4 md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="More"
          >
            <div className="flex items-center gap-2">
              <img src="/loon-calling.png" alt="" className="h-7" />
              <span className="text-lg font-semibold tracking-tight">tremolo</span>
              <button
                type="button"
                onClick={() => setMore(false)}
                className={`${btn.base} ${btn.quiet} ${btn.icon} ml-auto`}
                aria-label="Close menu"
                autoFocus
              >
                <X className="size-5" />
              </button>
            </div>
            {respond && <Section title="Respond">{respond}</Section>}
            {infrastructure && <Section title="Infrastructure">{infrastructure}</Section>}
            {explore && <Section title="Explore">{explore}</Section>}
            {dashboardList}
            {configure}
            <button type="button" onClick={() => theme.choose(nextTheme)} className={`${navClass({ isActive: false })} sm:hidden`}>
              <ThemeIcon className="size-4" /> Theme: {theme.theme}
            </button>
            {bottom}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header
            ref={header}
            className="sticky top-0 z-20 flex flex-col gap-2 border-b border-line bg-bg/85 px-4 py-2 backdrop-blur md:flex-row md:items-center md:px-6"
          >
            <div className="flex items-center gap-2 md:contents">
              <span className="flex shrink-0 items-center gap-1.5 font-semibold md:hidden">
                <img src="/loon-calling.png" alt="" className="h-5" /> tremolo {readOnly}
              </span>
              <button
                type="button"
                onClick={openJump}
                className={`${btn.base} ${btn.secondary} ml-auto gap-2 px-2 font-normal text-muted md:ml-0 md:w-64 md:justify-start lg:w-72`}
                aria-label={`Jump to a page, dashboard or host (${SHORTCUT})`}
                aria-keyshortcuts={SHORTCUT === "⌘K" ? "Meta+K" : "Control+K"}
              >
                <Search className="size-4" />
                <span className="hidden md:inline">Jump to…</span>
                <kbd className="ml-auto hidden rounded border border-line px-1.5 text-xs md:inline">{SHORTCUT}</kbd>
              </button>
              <div className="flex items-center gap-1.5 md:ml-auto">
                {showRange && range.seconds > LONG && (
                  <span
                    className="text-xs text-warn-ink"
                    title="Queries over more than a month can be slow; any that run out of time stop with why"
                  >
                    {loc.pathname.startsWith("/logs") ? "Long range: filter by namespace or service first" : "Long range: may be slow"}
                  </span>
                )}
                {showRange && (
                  <>
                    <select
                      value={range.label}
                      onChange={(e) => range.set(e.target.value)}
                      className={`${field} ${fieldSm} sm:hidden`}
                      aria-label="Time range"
                    >
                      {RANGES.map((r) => (
                        <option key={r.label}>{r.label}</option>
                      ))}
                    </select>
                    <div className="hidden sm:block">
                      <div className={seg.wrap} role="group" aria-label="Time range">
                        {RANGES.map((r) => (
                          <button
                            key={r.label}
                            type="button"
                            onClick={() => range.set(r.label)}
                            aria-pressed={range.label === r.label}
                            title={`Show the ${lastWords(r.label)}`}
                            className={seg.item}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                <Refresh />
                <button
                  type="button"
                  onClick={() => theme.choose(nextTheme)}
                  className={`${btn.base} ${btn.secondary} ${btn.icon} max-sm:hidden`}
                  title={`Theme: ${theme.theme}`}
                  aria-label={`Theme: ${theme.theme}`}
                >
                  <ThemeIcon className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setMore(true)}
                  className={`${btn.base} ${btn.secondary} ${btn.icon} md:hidden`}
                  aria-label="More: dashboards, settings, profile, sign out"
                >
                  <Menu className="size-4" />
                </button>
              </div>
            </div>
          </header>
          <main key={loc.pathname} className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 max-md:pb-24 md:px-6">
            {guest && loc.pathname === "/" ? (
              <GuestHome first={dashboards.data?.[0]?.id} loading={dashboards.isLoading} />
            ) : pageFor(me.data?.role, loc.pathname) ? (
              <ErrorBoundary what="This page" reset={loc.pathname}>
                <Outlet />
              </ErrorBoundary>
            ) : (
              <NotFound>{guest ? "This page isn't part of the guest view." : "This page needs the editor role."}</NotFound>
            )}
          </main>
        </div>
      </div>
      {!guest && (
        <TabBar alerts={respond ? badge : false} showAlerts={Boolean(respond)} onMore={() => setMore(true)} keep={keep} />
      )}
    </ThemeContext.Provider>
  );
}

/** TabBar is the phone's main navigation, at the bottom where a thumb reaches: the four places
 * used most, and More for the rest. */
function TabBar({ alerts, showAlerts, onMore, keep }: { alerts: ReactNode; showAlerts: boolean; onMore: () => void; keep: (to: string) => string }) {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${isActive ? "font-medium text-fg [&>svg]:text-accent" : "text-muted"}`;
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="Main"
    >
      <NavLink to="/" end className={tab}>
        <House className="size-5" /> Home
      </NavLink>
      {showAlerts && (
        <NavLink to="/alerts" className={tab}>
          <Bell className="size-5" /> Alerts
          {alerts && <span className="absolute top-1 left-1/2 ml-1.5">{alerts}</span>}
        </NavLink>
      )}
      <NavLink to="/d" className={tab}>
        <LayoutGrid className="size-5" /> Dashboards
      </NavLink>
      <NavLink to={keep("/logs")} className={tab}>
        <ScrollText className="size-5" /> Logs
      </NavLink>
      <button type="button" onClick={onMore} className={tab({ isActive: false })} aria-label="More: everything else, settings, profile">
        <Menu className="size-5" /> More
      </button>
    </nav>
  );
}
