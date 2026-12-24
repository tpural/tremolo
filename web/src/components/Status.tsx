import { CircleCheck, CircleDashed, Info, Moon, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";

/**
 * One status scale for the whole app. Each level has its own icon shape as well as its colour,
 * so status never rests on colour alone (WCAG 1.4.1) and survives colour blindness.
 */
export type Level = "bad" | "warn" | "good" | "info" | "sleep" | "unknown";

const ICON: Record<Level, LucideIcon> = {
  bad: OctagonAlert,
  warn: TriangleAlert,
  good: CircleCheck,
  info: Info,
  sleep: Moon,
  unknown: CircleDashed,
};

const INK: Record<Level, string> = {
  bad: "text-bad-ink",
  warn: "text-warn-ink",
  good: "text-good-ink",
  info: "text-info-ink",
  sleep: "text-sleep",
  unknown: "text-unknown",
};

const WORDS: Record<Level, string> = {
  bad: "Problem",
  warn: "Warning",
  good: "OK",
  info: "Note",
  sleep: "Asleep",
  unknown: "Unknown",
};

/** StatusIcon is a level's icon in its colour. With a label, screen readers hear it too. */
export function StatusIcon({ level, label, className = "size-4" }: { level: Level; label?: string; className?: string }) {
  const Icon = ICON[level];
  return <Icon className={`${className} shrink-0 ${INK[level]}`} aria-label={label ?? WORDS[level]} aria-hidden={label === "" || undefined} role="img" />;
}

/** inkFor is the text colour for a level, for numbers and words that carry it. */
export function inkFor(level: Level): string {
  return INK[level];
}

/** worst is the level a group shows: its most serious member's. */
export function worst(levels: Level[]): Level {
  const order: Level[] = ["bad", "warn", "unknown", "info", "sleep", "good"];
  for (const l of order) if (levels.includes(l)) return l;
  return "good";
}
