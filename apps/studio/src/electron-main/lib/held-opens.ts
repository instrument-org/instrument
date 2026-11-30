/** What a driven run is asked to open on the computer. */
export type OpenKind = "external" | "path" | "reveal";

/**
 * Set by `holdNativeForDriving` for a run an agent drives off screen: records
 * an open in place of doing it, and says whether it did. Kept apart from
 * `held-native` so the openers below import nothing of the window's.
 */
let holder: ((kind: OpenKind, target: string) => boolean) | undefined;

export function holdOpensWith(
  hold: (kind: OpenKind, target: string) => boolean,
) {
  holder = hold;
}

/** Whether a driven run kept this open for its script rather than doing it. */
export function opensHeld(kind: OpenKind, target: string) {
  return holder?.(kind, target) ?? false;
}
