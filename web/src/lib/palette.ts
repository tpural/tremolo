/** One thing the quick-jump box can open or do. */
export interface JumpItem {
  /** What it's called, matched against what's typed. */
  label: string;
  /** The heading it's listed under: "Pages", "Dashboards", "Hosts", "Actions". */
  group: string;
  /** Where it goes, or what it does instead. */
  to?: string;
  run?: () => void;
  /** A quiet line beside the label, also matched. */
  hint?: string;
  /** More words it answers to, not shown. */
  keywords?: string;
}

/** score is how well an item matches what's typed; 0 is not at all. Every word typed has to be in it. */
export function score(item: JumpItem, typed: string): number {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const label = item.label.toLowerCase();
  const all = `${label} ${(item.hint ?? "").toLowerCase()} ${(item.keywords ?? "").toLowerCase()}`;
  let total = 0;
  for (const w of words) {
    if (label.startsWith(w)) total += 8;
    else if (new RegExp(`(^|[\\s/._-])${escape(w)}`).test(label)) total += 5;
    else if (label.includes(w)) total += 3;
    else if (all.includes(w)) total += 1;
    else return 0;
  }
  // Shorter labels are closer matches for the same words.
  return total + 1 / (1 + label.length);
}

/** rank keeps the items that match, best first, and at most limit of them. Groups keep their order for an empty box. */
export function rank(items: JumpItem[], typed: string, limit = 50): JumpItem[] {
  if (!typed.trim()) return items.slice(0, limit);
  return items
    .map((item, i) => ({ item, i, s: score(item, typed) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item);
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
