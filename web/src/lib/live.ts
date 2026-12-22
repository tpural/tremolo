import { focusManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

/**
 * Auto-refresh can be paused, so a table that reorders itself every 30 seconds
 * holds still while someone reads it. Pausing lasts until it's resumed or the
 * page is reloaded. It works through TanStack Query's focus state, which
 * every refetchInterval already respects, so no query needs to know.
 */
let paused = false;
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isPaused() {
  return paused;
}

export function setPaused(next: boolean) {
  if (next === paused) return;
  paused = next;
  // Unfocused queries skip their interval; undefined goes back to following the tab's visibility.
  focusManager.setFocused(next ? false : undefined);
  for (const fn of listeners) fn();
}

/** usePaused is whether auto-refresh is paused, and a way to change it. */
export function usePaused(): [boolean, (next: boolean) => void] {
  return [useSyncExternalStore(subscribe, isPaused, isPaused), setPaused];
}

/** freshness says how long ago data arrived, coarsely, so it doesn't flicker: "just now", "40s ago", "3m ago". */
export function freshness(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${Math.floor(s / 10) * 10}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
