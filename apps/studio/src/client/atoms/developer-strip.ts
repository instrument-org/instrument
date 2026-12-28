import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { APP_FLAVOR } from "@instrument-org/shared";
import { atom } from "jotai";

/** Set to throw during the band's render, inside the window's error boundary. */
export const crashWindowAtom = atom(false);

/**
 * Whether this build says what it is in a band along the window's foot, as
 * preview and development builds do, since several can be open at once. A
 * released build has its version under the person's name in the sidebar.
 */
export const HAS_DEVELOPER_STRIP = APP_FLAVOR.kind !== "release";

/** Whether this window draws the band along its foot. */
export function useDeveloperStripShown() {
  const isDeveloperMode = useDeveloperMode();
  return isDeveloperMode && HAS_DEVELOPER_STRIP;
}
