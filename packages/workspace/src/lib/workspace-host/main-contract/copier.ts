import { rowTable } from "./rows";

/**
 * Main's records copier as the host reaches it (K1-copier): main relays its
 * one copier client, call by call, so the copier stays the one sender for
 * this device.
 */
export interface CopierService {
  /** Settles once the copier has looked at the workspace folder once. */
  lookedOnce(): Promise<void>;
}

/** How each of the copier's functions crosses (K1-copier). */
export const copierRows = rowTable<CopierService>()({ lookedOnce: "call" });
