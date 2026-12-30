// Checks the workspace's link between processes
// (packages/workspace/src/lib/workspace-host/link.ts) over Electron's own
// MessagePortMain, between this main process and a utility process, where
// its unit tests use Node's MessageChannel: binary data and a Blob arrive
// as themselves, a stream's items arrive, an aborted call fails with its
// signal's reason and aborts the far side, and a call in flight when the far
// process is killed fails at once. A hidden window's port to a utility
// process, as a window's port to the host is, has to see `close` once that
// process dies (HostLink fails its calls by it), and the process its end
// once the window reloads. CI runs it on Linux with the first browser
// shard; run it after changing the link:
//
//   pnpm --filter @instrument-org/studio check:host-link
//
// Shows no window; exits 0 when every check passes.

import {
  LinkClosedError,
  overPort,
} from "@instrument-org/workspace/workspace-host-link";
import { type RouterClient } from "@orpc/server";
import {
  app,
  BrowserWindow,
  ipcMain,
  MessageChannelMain,
  utilityProcess,
} from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isEqual } from "radashi";

import type { FarSideRouter } from "./host-link-fixture/far-side.ts";

/** How soon a call in flight has to fail once its far process is killed. */
const PROMPT_MS = 2000;

const userData = fs.mkdtempSync(path.join(os.tmpdir(), "host-link-"));
app.setPath("userData", userData);
app.dock?.hide();

setTimeout(() => {
  console.log("Gave up after 60 s");
  process.exit(2);
}, 60_000).unref();

let failed = 0;
const check = (name: string, seen: unknown, expected: unknown) => {
  const passed = isEqual(seen, expected);
  console.log(
    passed
      ? `pass ${name}`
      : `FAIL ${name}: saw ${JSON.stringify(seen)}, expected ${JSON.stringify(expected)}`,
  );
  if (!passed) {
    failed++;
  }
};

/** What `call` rejected with, or `undefined` when it resolved. */
async function rejection(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
    return undefined;
  } catch (error) {
    return error;
  }
}

async function main() {
  const child = utilityProcess.fork(
    path.join(import.meta.dirname, "host-link-fixture", "far-side.ts"),
    [],
    { serviceName: "Host link check", stdio: "inherit" },
  );
  const { port1, port2 } = new MessageChannelMain();
  child.postMessage(null, [port2]);
  const { client, closed } = overPort<RouterClient<FarSideRouter>>(port1);

  const sent = new Uint8Array([0, 1, 254, 255]);
  const answer = await client.bytes(sent);
  check("binary data arrives as itself", answer.arrivedAsBytes, true);
  check(
    "binary data comes back as itself and equal",
    answer.bytes instanceof Uint8Array && [...answer.bytes],
    [...sent],
  );

  const blob = await client.blob(new Blob(["sent"]));
  check("a Blob arrives as itself", blob.arrivedAsBlob, true);
  check(
    "a Blob comes back as itself",
    blob.blob instanceof Blob && (await blob.blob.text()),
    "sent back",
  );

  const items: unknown[] = [];
  for await (const item of await client.numbers()) {
    items.push(item);
  }
  check("a stream's items arrive", items, [1, new Uint8Array([2])]);

  for (const name of ["AbortError", "TimeoutError"]) {
    const controller = new AbortController();
    const call = client.hang(undefined, { signal: controller.signal });
    // Gives the call time to reach the far side before it is aborted.
    await client.aborted();
    const reason = new DOMException("Stopped", name);
    controller.abort(reason);
    const error = await rejection(call);
    check(
      `an aborted call fails with its signal's reason (${name})`,
      error === reason && (error as DOMException).name,
      name,
    );
  }
  let abortedThere: string[] = [];
  for (let tries = 0; tries < 50 && abortedThere.length < 2; tries++) {
    abortedThere = await client.aborted();
  }
  check("the far side sees each abort", abortedThere, ["hang", "hang"]);

  const inFlight = client.hang();
  await client.aborted();
  const killedAt = performance.now();
  child.kill();
  const error = await rejection(inFlight);
  const took = performance.now() - killedAt;
  check(
    "a call in flight when the far process is killed fails",
    error instanceof LinkClosedError,
    true,
  );
  check(
    `it fails within ${PROMPT_MS} ms`,
    took < PROMPT_MS ? "prompt" : `${Math.round(took)} ms`,
    "prompt",
  );
  check("the link's closed signal fires", closed.aborted, true);
  check(
    "a call after the far process is gone fails",
    (await rejection(client.aborted())) instanceof LinkClosedError,
    true,
  );

  await checkWindowPort();

  // The window's profile may still be closing its files.
  fs.rmSync(userData, { force: true, maxRetries: 10, recursive: true });
  console.log(failed === 0 ? "Every check passed" : `${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

/**
 * A page that takes the port main sends it, and tells main once that port
 * closes. Node in the page only to talk to main; the app's own windows
 * take their port through the preload.
 */
const WINDOW_PAGE = `data:text/html,<script>
const { ipcRenderer } = require("electron");
ipcRenderer.on("port", (event) => {
  const [port] = event.ports;
  port.addEventListener("close", () => ipcRenderer.send("port-closed"));
  port.start();
  ipcRenderer.send("port-taken");
});
ipcRenderer.send("page-ready");
</script>`;

/** Resolves with true once main hears `channel` from the window, or false after `ms`. */
function heard(channel: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ipcMain.removeAllListeners(channel);
      resolve(false);
    }, ms);
    ipcMain.once(channel, () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function checkWindowPort() {
  const child = utilityProcess.fork(
    path.join(import.meta.dirname, "host-link-fixture", "far-side.ts"),
    [],
    { serviceName: "Host link check", stdio: "inherit" },
  );
  const control = new MessageChannelMain();
  child.postMessage(null, [control.port2]);
  const { client } = overPort<RouterClient<FarSideRouter>>(control.port1);
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: true },
  });
  /** Loads the page, or loads it again, and hands it a port to `child`. */
  const grantPort = async (load: () => Promise<void>) => {
    const ready = heard("page-ready", 10_000);
    await load();
    await ready;
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage("watch", [port2]);
    const taken = heard("port-taken", 10_000);
    window.webContents.postMessage("port", null, [port1]);
    return taken;
  };

  check(
    "a window takes a port to a utility process",
    await grantPort(() => window.loadURL(WINDOW_PAGE)),
    true,
  );
  await grantPort(() => {
    window.webContents.reload();
    return Promise.resolve();
  });
  let closedThere = 0;
  for (
    const until = performance.now() + PROMPT_MS;
    closedThere < 1 && performance.now() < until;
  ) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    closedThere = await client.watchedClosed();
  }
  check(
    "the utility process sees a window's port close once the window reloads",
    closedThere,
    1,
  );

  const closed = heard("port-closed", PROMPT_MS);
  child.kill();
  check(
    `a window's port sees close within ${PROMPT_MS} ms of its utility process dying`,
    await closed,
    true,
  );
  window.destroy();
}

void app.whenReady().then(main);
