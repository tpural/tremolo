import { createContext, useContext } from "react";
import type { PanelScope } from "./api";

/** PanelScopeContext holds the panel a read is for, when reads must go through its dashboard (as a guest's do). */
export const PanelScopeContext = createContext<PanelScope | undefined>(undefined);

/** usePanelScope is the panel reads are for, if they must say so. */
export function usePanelScope(): PanelScope | undefined {
  return useContext(PanelScopeContext);
}
