import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { is } from "@electron-toolkit/utils";
import { session, type Session } from "electron";
import { ElectronChromeExtensions } from "electron-chrome-extensions";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { registerAppProtocol } from "./app-protocol";
import { logger } from "./electron-logger";
import { applySpellCheckerLanguages } from "./spellcheck-languages";
import { applyStandardUserAgent } from "./user-agent";

/**
 * What every session that draws the app's own windows needs: the standard user
 * agent for the app's remote requests (avatars, embedded remote images), the
 * permission policy, the `app:` protocol, and the `crx:` protocol the browser
 * extensions' action icons load over.
 */
export function configureAppSession(ses: Session): void {
  // Present the identity of an ordinary Chromium-derived browser, with matching
  // client hints, for compatibility with services that respond differently to
  // the Electron UA.
  applyStandardUserAgent(ses);
  applySpellCheckerLanguages(ses);

  ses.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      // The app's own document may go full screen (the file viewer's player);
      // a frame inside it, such as a page a reply draws, may not. A page in
      // the in-app browser asks its own session (`guest-session.ts`).
      callback(permission !== "fullscreen" || details.isMainFrame);
    },
  );

  registerAppProtocol(ses);
  // Before any window loads: a frame is given its loaders for custom schemes
  // when its page commits, so a handler registered later never serves it.
  // Answers 404 until the extensions are enabled on the browser session
  // (`browser-view/extensions.ts`).
  ElectronChromeExtensions.handleCRXProtocol(ses);
}

let appSession: null | Session = null;

/**
 * The Chromium profile the app window runs on, one per
 * workspace on this computer, so two workspaces never share cookies or
 * caches. What the windows keep across launches is not here but in files the
 * main process owns (`stores/workspace/kept-state.ts`). The in-app browser
 * has a profile of its own beside it (`browser-session`).
 */
function appSessionDir(): string {
  return path.join(workspaceBrowserDir(), "app-session");
}

export function getAppSession(): Session {
  if (appSession === null) {
    const dir = appSessionDir();
    fs.mkdirSync(dir, { recursive: true });
    appSession = session.fromPath(dir);
    configureAppSession(appSession);
  }
  return appSession;
}

/** Longer than the quit teardown, so only a predecessor that is stuck is outwaited. */
const PREVIOUS_DEV_INSTANCE_WAIT_MS = 30_000;

/**
 * Under `pnpm dev`, a main-process rebuild kills Electron and starts the next
 * one at once, while the old one is still in its quit teardown holding this
 * profile. Chromium gives a second process on a held profile an in-memory
 * localStorage, so the new window would open on the default tab and nothing it
 * saved would reach disk. So a dev instance waits for the one it replaces: the
 * process last recorded on the profile, when it has the same parent (the same
 * electron-vite). An instance from another checkout on the same workspace is
 * not waited for; the two cannot share the profile either way.
 */
export async function waitForPreviousDevInstance(): Promise<void> {
  if (!is.dev) {
    return;
  }
  const dir = appSessionDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "dev-instance.json");
  const previous = readDevInstance(file);
  if (previous && previous.pid !== process.pid) {
    if (previous.ppid === process.ppid) {
      const deadline = Date.now() + PREVIOUS_DEV_INSTANCE_WAIT_MS;
      while (isAlive(previous.pid) && Date.now() < deadline) {
        await sleep(100);
      }
    } else if (isAlive(previous.pid)) {
      logger.warn(
        `Another dev instance (pid ${previous.pid}) holds this workspace's app session; this window's localStorage will not persist.`,
      );
    }
  }
  fs.writeFileSync(
    file,
    JSON.stringify({ pid: process.pid, ppid: process.ppid }),
  );
}

function readDevInstance(
  file: string,
): undefined | { pid: number; ppid: number } {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (
      typeof value === "object" &&
      value !== null &&
      "pid" in value &&
      "ppid" in value &&
      typeof value.pid === "number" &&
      typeof value.ppid === "number"
    ) {
      return { pid: value.pid, ppid: value.ppid };
    }
  } catch {
    // No record yet, or one cut short: nothing to wait for.
  }
  return undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: alive, just not ours to signal.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
