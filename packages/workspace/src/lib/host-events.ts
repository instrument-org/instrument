import { changesTo } from "./live-changes";

/**
 * What the host app hears from the workspace, without reaching its event
 * bus. The bus stays the workspace's own, so the workspace can move out of
 * the host's process with these as the only calls that cross; what the host
 * tells the workspace goes through calls of the workspace's own
 * (`appChanged`).
 */

/**
 * Fires each time the workspace's apps change, until `signal` aborts: what
 * the app did to one, and while anyone listens, any change to the apps store,
 * made here or on another device. Subscribed as it is called, as `liveRead`
 * needs.
 */
export function appListChanges(signal: AbortSignal | undefined) {
  return changesTo("app.updated", signal);
}
