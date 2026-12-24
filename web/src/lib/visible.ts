import { useEffect, useState, type RefObject } from "react";

/**
 * useSeen is true once the element has come within about a screen of the viewport, and stays
 * true. Panels far down a dashboard load when you scroll towards them, not all at once.
 * Without IntersectionObserver (tests, old browsers) everything counts as seen.
 */
export function useSeen(ref: RefObject<Element | null>, margin = "100% 0px"): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: margin },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [ref, margin, seen]);
  return seen;
}
