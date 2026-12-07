/** `globalThis` as it is in every runtime: no `window` in node, and no preload in a browser or a test. */
const scope: { window?: { api?: Window["api"] } } = globalThis;

/** The preload's `window.api`, absent outside Electron's renderer. */
export function windowApi(): Window["api"] | undefined {
  return scope.window?.api;
}
