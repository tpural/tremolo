import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearchParams } from "react-router";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api";
import { rangeSeconds, withRange } from "./time";
import { withChoices } from "./variables";

/** useRange is the page's time range, kept in the URL as ?range=1h. Without one it's the page's own default. */
export function useRange(fallback = "1h") {
  const [params, setParams] = useSearchParams();
  const label = params.get("range") ?? fallback;
  const set = (r: string) =>
    setParams(
      (p) => {
        p.set("range", r);
        return p;
      },
      { replace: true },
    );
  return { label, seconds: rangeSeconds(label), set };
}

/** Picked holds the dashboard's choices other than the defaults, by variable. */
export const Picked = createContext<Record<string, string>>({});

/** useKeep returns a function that keeps the page's time range and choices in a panel's link. */
export function useKeep() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const picked = useContext(Picked);
  return (to: string) => withRange(withChoices(to, pathname, picked), params.get("range"));
}

export function useHosts(enabled = true) {
  return useQuery({ enabled, queryKey: ["hosts"], queryFn: ({ signal }) => api.hosts(signal), refetchInterval: 15_000 });
}

export function useAlerts(enabled = true) {
  return useQuery({ enabled, queryKey: ["alerts"], queryFn: ({ signal }) => api.alerts(signal), refetchInterval: 15_000, retry: false });
}

/** useRunbookProposals are agents' runbook edits waiting for a person. */
export function useRunbookProposals(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["runbook-proposals"],
    queryFn: ({ signal }) => api.runbookProposals(signal),
    refetchInterval: 60_000,
    retry: false,
  });
}

/** useMe is the signed-in user; its error is a 401 when nobody is. */
export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: ({ signal }) => api.me(signal), staleTime: 60_000, retry: false });
}

/** useFrontendApps lists the browser apps sending data; the Frontend tab shows once there's one. */
export function useFrontendApps(enabled = true) {
  return useQuery({ enabled, queryKey: ["frontend"], queryFn: ({ signal }) => api.frontend(signal), staleTime: 60_000, retry: false });
}

export function useDashboards() {
  return useQuery({ queryKey: ["dashboards"], queryFn: ({ signal }) => api.dashboards(signal), staleTime: 60_000 });
}

/** useTheme follows the system unless the user picked light or dark. */
export function useTheme() {
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme ?? "system");
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystemDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const choose = (t: string) => {
    if (t === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try {
      if (t === "system") localStorage.removeItem("tremolo-theme");
      else localStorage.setItem("tremolo-theme", t);
    } catch {
      // storage unavailable: the choice lasts until reload
    }
    setTheme(t);
  };
  const effective = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  return { theme, effective, choose };
}

export function useVersion() {
  return useQuery({ queryKey: ["version"], queryFn: api.version, staleTime: Infinity });
}

/** useOpenInvestigations is the agents' open work, when agents are on. */
export function useOpenInvestigations() {
  const version = useVersion();
  return useQuery({
    queryKey: ["investigations", "open,escalated"],
    queryFn: ({ signal }) => api.investigations({ status: "open,escalated" }, signal),
    enabled: Boolean(version.data?.agents),
    refetchInterval: 15_000,
  });
}
