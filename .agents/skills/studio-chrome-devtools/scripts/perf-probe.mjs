// Installs perf-probe-page.js, which counts what the app window does: React
// commits and the components behind them, RPC messages and bytes per procedure,
// and DOM mutations, with long animation frames beside them. Read it with
// `window.__perfProbe.snapshot()`.
//
// A run that installs it needs `--allow-reload`: the probe has to be in place
// before the renderer's first script, so installing it reloads the window.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROBE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "perf-probe-page.js",
);

/** Puts the probe ahead of the renderer's scripts and reloads; when it reloaded. */
export async function installProbe(app) {
  await app.cdp.send("Page.enable");
  await app.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: readFileSync(PROBE, "utf8"),
  });
  const reloadAt = Date.now();
  await app.cdp.send("Page.reload");
  return reloadAt;
}
