import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { change } from "../lib/format";
import { RANGES } from "../lib/time";

/** ChangeNote is a number's change from the period just before, in words with an arrow. Neutral in
 * colour on purpose: whether up is good depends on the number. `ago` words it as a reading that long
 * ago (a metric's value then), not a count over the period before. */
export function ChangeNote({
  now,
  before,
  unit,
  rangeSeconds,
  ago = false,
}: {
  now: number;
  before?: number;
  unit?: string;
  rangeSeconds: number;
  ago?: boolean;
}) {
  if (before === undefined) return null;
  const c = change(now, before, unit);
  if (!c) return null;
  const Icon = c.dir === "up" ? ArrowUpRight : c.dir === "down" ? ArrowDownRight : Minus;
  const label = RANGES.find((r) => r.seconds === rangeSeconds)?.label;
  return (
    <p className="mt-0.5 inline-flex items-center gap-0.5 text-xs font-normal text-muted" title={`Before: ${before}`}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {c.words}
      {label && <span>{ago ? ` vs ${label} ago` : ` vs previous ${label}`}</span>}
    </p>
  );
}

/** Sparkline is a small line of a value over the time range, for its shape, not its numbers. */
export function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
  const nums = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (nums.length < 2) return null;
  const [lo, hi] = [Math.min(...nums), Math.max(...nums)];
  const span = hi - lo || 1;
  const w = 100;
  const h = 24;
  const step = w / (values.length - 1);
  // Gaps in the data stay gaps.
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    const y = h - 2 - ((v - lo) / span) * (h - 4);
    d += `${pen ? "L" : "M"}${(i * step).toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="mt-1 h-6 w-full max-w-40 text-accent" role="img" aria-label={label}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
