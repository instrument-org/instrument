import { type HumanCheckReason } from "@instrument-org/workspace/workspace-host-protocol";
import {
  type OnHeadersReceivedListenerDetails,
  type WebContents,
} from "electron";
import { noop } from "radashi";

import { guests } from "./guest-registry";
import { HUMAN_CHECK_SOURCE } from "./human-check-page-script";

/** The isolated world the page check runs in, apart from the page's and the other agent worlds. */
const CHECK_WORLD = 1080;

/** How long the page check may take before it counts as having found nothing. */
const CHECK_TIMEOUT_MS = 1000;

/**
 * How long a check waits for a main-frame load already under way (a click
 * that navigated) to settle, so it reads the page the agent is now on.
 */
const LOAD_WAIT_MS = 3000;

const REASONS = new Set<unknown>([
  "account-warning",
  "challenge",
  "rate-limit",
]);

const isReason = (value: unknown): value is HumanCheckReason =>
  REASONS.has(value);

/**
 * What a main frame's response says before the page can say anything: a
 * Cloudflare challenge (`cf-mitigated: challenge`) or a 429. Read from the
 * headers the network gave, which no script in the page can set.
 */
export function responseHumanCheck(
  details: Pick<
    OnHeadersReceivedListenerDetails,
    "resourceType" | "responseHeaders" | "statusCode"
  >,
): HumanCheckReason | undefined {
  if (details.resourceType !== "mainFrame") {
    return undefined;
  }
  const mitigated = Object.entries(details.responseHeaders ?? {}).find(
    ([name]) => name.toLowerCase() === "cf-mitigated",
  )?.[1];
  const values =
    typeof mitigated === "string" ? [mitigated] : (mitigated ?? []);
  if (values.some((value) => value.trim().toLowerCase() === "challenge")) {
    return "challenge";
  }
  return details.statusCode === 429 ? "rate-limit" : undefined;
}

/**
 * Keeps on the guest's record what its latest main-frame response said, by
 * that response's address, for `humanCheckOf` to read once the document
 * commits. Called from the session's one headers listener.
 */
export function noteHumanCheckResponse(
  details: OnHeadersReceivedListenerDetails,
): void {
  if (details.resourceType !== "mainFrame") {
    return;
  }
  const record =
    details.webContentsId === undefined
      ? undefined
      : guests.get(details.webContentsId);
  if (!record) {
    return;
  }
  const reason = responseHumanCheck(details);
  record.responseCheck =
    reason === undefined ? undefined : { reason, url: details.url };
}

/**
 * Whether the page in a guest asks for what only a person can do, and the
 * address of the document that does: the main frame's response first, then
 * the page check in an isolated world. Nothing for a guest with no document.
 */
export async function humanCheckOf(
  wc: WebContents,
): Promise<{ reason: HumanCheckReason; url: string } | undefined> {
  await loadSettled(wc);
  if (wc.isDestroyed()) {
    return undefined;
  }
  const url = guests.documentOf(wc.id, wc.mainFrame);
  if (url === undefined) {
    return undefined;
  }
  const response = guests.get(wc.id)?.responseCheck;
  // A response carries no fragment; the committed address can.
  if (response !== undefined && response.url === url.split("#")[0]) {
    return { reason: response.reason, url };
  }
  const reason = await runCheck(wc);
  return isReason(reason) ? { reason, url } : undefined;
}

/** Resolves once a main-frame load under way stops, or at the wait's end. */
async function loadSettled(wc: WebContents): Promise<void> {
  if (wc.isDestroyed() || !wc.isLoadingMainFrame()) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      if (!wc.isDestroyed()) {
        wc.off("dom-ready", done);
        wc.off("did-stop-loading", done);
        wc.off("did-fail-load", done);
      }
      resolve();
    };
    const timer = setTimeout(done, LOAD_WAIT_MS);
    wc.once("dom-ready", done);
    wc.once("did-stop-loading", done);
    wc.once("did-fail-load", done);
    wc.once("destroyed", done);
  });
}

async function runCheck(wc: WebContents): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await Promise.race([
    // Called inside the chain so a contents torn down meanwhile rejects
    // rather than throws.
    Promise.resolve()
      .then(
        // Cast: Electron types the script's answer as `any`.
        () =>
          wc.executeJavaScriptInIsolatedWorld(CHECK_WORLD, [
            { code: `(${HUMAN_CHECK_SOURCE})()` },
          ]) as Promise<unknown>,
      )
      .catch(noop),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, CHECK_TIMEOUT_MS);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}
