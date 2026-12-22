/**
 * toggle is which series a chart hides after a click on one in its legend.
 * A plain click shows that series alone, or everything again if it already
 * was alone. With a modifier key (additive) it shows or hides just that one.
 */
export function toggle(hidden: ReadonlySet<number>, i: number, count: number, additive: boolean): Set<number> {
  if (additive) {
    const next = new Set(hidden);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    // Hiding the last one shown would leave an empty chart; show everything instead.
    return next.size >= count ? new Set() : next;
  }
  const alone = !hidden.has(i) && hidden.size === count - 1;
  if (alone) return new Set();
  return new Set(Array.from({ length: count }, (_, j) => j).filter((j) => j !== i));
}
