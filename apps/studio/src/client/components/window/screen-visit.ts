import { createContext, useContext } from "react";

/** The group tab a screen is drawn in and which of the tab's visits it shows (`visitIdOf`). */
interface ScreenVisit {
  tabId: string;
  visitId: string;
}

export const ScreenVisitContext = createContext<ScreenVisit | null>(null);

/** The visit this screen is drawn for, or null outside a group's tab. */
export function useScreenVisit(): ScreenVisit | null {
  return useContext(ScreenVisitContext);
}
