import { ArrowLeft } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { withRange } from "../lib/time";

/** Shared look for controls, so every page's buttons, fields and badges match. */

export const btn = {
  base: "inline-flex h-8 items-center justify-center gap-1.5 rounded-control px-3 text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-60",
  primary: "bg-accent text-on-accent hover:bg-accent/90",
  secondary: "border border-line-strong bg-panel text-fg hover:border-accent hover:bg-panel-2",
  quiet: "text-muted hover:bg-panel-2 hover:text-fg",
  danger: "text-bad-ink hover:bg-bad/10",
  sm: "h-7 gap-1 px-2 text-xs",
  icon: "size-8 px-0",
};

/** button joins a variant with the base, and sm when asked. */
export function button(variant: "primary" | "secondary" | "quiet" | "danger", size?: "sm" | "icon") {
  return [btn.base, btn[variant], size ? btn[size] : ""].join(" ");
}

// Solid borders and a solid focus ring: both stay above 3:1 against the panel in either theme.
export const field =
  "h-8 rounded-control border border-line-strong bg-panel px-2.5 text-sm text-fg placeholder:text-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-60";
export const fieldSm = "h-7 px-2 text-xs";

export const seg = {
  wrap: "inline-flex rounded-lg border border-line bg-panel p-0.5",
  item: "rounded-control px-2.5 py-1 text-xs text-muted hover:text-fg aria-pressed:bg-panel-2 aria-pressed:font-medium aria-pressed:text-fg",
};

export const card = "rounded-card border border-line bg-panel";
export const row = "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm";

export const callout = {
  base: "rounded-card border p-4",
  bad: "border-bad/40 bg-bad/5",
  warn: "border-warn/40 bg-warn/5",
  calm: "border-line bg-panel",
};

// 12 px at the smallest: badges carry meaning, so they must stay readable on a phone.
export const badge = "inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 text-xs font-semibold";
export const badgeTone = {
  bad: "bg-bad/12 text-bad-ink",
  warn: "bg-warn/12 text-warn-ink",
  good: "bg-good/12 text-good-ink",
  // Info isn't the link colour, so a badge never looks clickable.
  info: "bg-info/12 text-info-ink",
  sleep: "bg-sleep/12 text-sleep",
  unknown: "border border-dashed border-unknown text-unknown",
  neutral: "border border-line text-muted",
};

export const pill = "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs";
export const skeleton = "animate-pulse rounded-control bg-panel-2";

/** useDocumentTitle names the browser tab after the page, e.g. "Logs · tremolo", while it's open. */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · tremolo`;
    return () => {
      document.title = "tremolo";
    };
  }, [title]);
}

/** PageHeader is a page's title, a line about it, an optional way back, and its actions. It names the browser tab too. */
export function PageHeader({
  title,
  sub,
  back,
  actions,
  mono,
  docTitle,
}: {
  title: ReactNode;
  sub?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  mono?: boolean;
  /** The tab's name when title isn't plain text. */
  docTitle?: string;
}) {
  const [params] = useSearchParams();
  useDocumentTitle(docTitle ?? (typeof title === "string" ? title : undefined));
  return (
    <div className="space-y-1">
      {back && (
        <Link to={withRange(back.to, params.get("range"))} className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className={`text-2xl font-semibold tracking-tight ${mono ? "font-mono" : ""}`}>{title}</h1>
        {sub && <div className="text-sm text-muted">{sub}</div>}
        {actions && <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">{actions}</div>}
      </div>
    </div>
  );
}

/** SectionHeader titles a part of a page, with its actions on the right. */
export function SectionHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-base font-semibold">{title}</h2>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** EmptyState says there's nothing here, with the quiet loon unless compact. */
export function EmptyState({ children, action, compact }: { children: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center gap-2 text-center text-sm text-muted ${compact ? "py-6" : "py-12"}`}>
      {!compact && <img src="/loon-quiet.png" alt="" className="w-16 opacity-60" />}
      <div>{children}</div>
      {action}
    </div>
  );
}

/** NotFound is a page that isn't there, or isn't for this person, with a way back to the start. */
export function NotFound({ children = "There's no page at this address." }: { children?: ReactNode }) {
  useDocumentTitle("Not found");
  return (
    <EmptyState
      action={
        <Link to="/" className={button("secondary", "sm")}>
          Go to Hosts
        </Link>
      }
    >
      {children}
    </EmptyState>
  );
}

/** message is an error's text, without the "Error: " String() adds. */
export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** ErrorNote shows an error's message, never "Error: …". */
export function ErrorNote({ error }: { error: unknown }) {
  return (
    <p role="alert" className="rounded-lg border border-bad/40 bg-bad/5 px-3 py-2 text-sm text-bad">
      {message(error)} <Narrower error={error} />
    </p>
  );
}

/** Narrower offers the last 7 days when a query over a longer range ran out of time. */
export function Narrower({ error }: { error: unknown }) {
  const [params, setParams] = useSearchParams();
  const range = params.get("range") ?? "";
  if (!message(error).includes("took longer than") || !["30d", "90d", "1y"].includes(range)) return null;
  return (
    <button
      type="button"
      className="font-medium underline underline-offset-2"
      onClick={() =>
        setParams(
          (p) => {
            p.set("range", "7d");
            return p;
          },
          { replace: true },
        )
      }
    >
      Try the last 7 days
    </button>
  );
}

/** Confirm is a delete that asks first: the first click says what will happen, the second does it. */
export function Confirm({
  label,
  ask,
  onConfirm,
  disabled,
  icon,
}: {
  label: ReactNode;
  ask: ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => (asking ? onConfirm() : setAsking(true))}
      onBlur={() => setAsking(false)}
      className={`${btn.base} ${btn.sm} ${asking ? "bg-bad/10 text-bad" : btn.quiet}`}
    >
      {icon}
      {asking ? ask : label}
    </button>
  );
}
