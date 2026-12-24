import { createContext, useContext } from "react";

/**
 * refreshFor is how often a panel showing this many seconds refetches. A short range changes
 * every few seconds; a week's worth barely moves in a minute, so polling it every 30 s only
 * loads the server.
 */
export function refreshFor(rangeSeconds: number): number {
  if (rangeSeconds <= 3600) return 30_000;
  if (rangeSeconds <= 86_400) return 60_000;
  if (rangeSeconds <= 7 * 86_400) return 5 * 60_000;
  return 15 * 60_000;
}

/** RefreshContext is the refetch interval for the panels inside it. */
export const RefreshContext = createContext(30_000);

/** useRefresh is the interval panels should poll at, but never more often than min. */
export function useRefresh(min = 0): number {
  return Math.max(min, useContext(RefreshContext));
}
