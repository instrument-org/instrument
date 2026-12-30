import { type HumanCheck } from "@instrument-org/workspace/workspace-host-protocol";
import {
  type OnHeadersReceivedListenerDetails,
  type WebContents,
} from "electron";
import { noop } from "radashi";

import { registrableDomainOf } from "@/shared/registrable-domain";
import { guests } from "./guest-registry";
import { HUMAN_CHECK_SOURCE, PAGE_SHOWS } from "./human-check-page-script";
import { loadSettled } from "./load-settled";

/** The isolated world the page check runs in, apart from the page's and the other agent worlds. */
const CHECK_WORLD = 1080;

/** How long the page check may take before it counts as not read. */
const CHECK_TIMEOUT_MS = 1000;

/**
 * How long a check waits for a main-frame load already under way (a click
 * that navigated) to settle, so it reads the page the agent is now on.
 */
const LOAD_WAIT_MS = 3000;

/**
 * How long a page has to have been up before it counts as what came after a
 * check, which can go through a page or two of its own on the way.
 */
const PASSED_AFTER_MS = 2000;

/** The statuses a site refuses with, whose page is no sign that it let anyone in. */
const REFUSED = new Set([403, 429, 503]);

/** The headers a service answers with when its response is a check, and what each says for one. */
const CHALLENGE_HEADERS = new Map([
  // Cloudflare
  ["cf-mitigated", ["challenge"]],
  // AWS WAF
  ["x-amzn-waf-action", ["captcha", "challenge"]],
]);

/**
 * Whether a main frame's response says it is a human check. Read from the
 * headers the network gave, which no script in the page can set.
 */
export function isChallengeResponse(
  details: Pick<
    OnHeadersReceivedListenerDetails,
    "resourceType" | "responseHeaders"
  >,
): boolean {
  return (
    details.resourceType === "mainFrame" &&
    Object.entries(details.responseHeaders ?? {}).some(([name, values]) => {
      const says = CHALLENGE_HEADERS.get(name.toLowerCase());
      return [values]
        .flat()
        .some((value) => says?.includes(value.trim().toLowerCase()));
    })
  );
}

/**
 * Keeps on the guest's record whether its latest main-frame response is a
 * human check, for the document that response becomes (`mainDocument`).
 * Called from the session's one headers listener.
 */
export function noteHumanCheckResponse(
  details: OnHeadersReceivedListenerDetails,
): void {
  if (
    details.resourceType !== "mainFrame" ||
    details.webContentsId === undefined
  ) {
    return;
  }
  const record = guests.get(details.webContentsId);
  if (record) {
    record.challengeResponse = isChallengeResponse(details)
      ? details.url
      : undefined;
  }
}

/**
 * Whether the page in a guest asks for what only a person can do. Nothing for
 * a guest with no document, or a page that could not be read.
 */
export async function humanCheckOf(
  wc: WebContents,
): Promise<HumanCheck | undefined> {
  await loadSettled(wc, LOAD_WAIT_MS);
  if (wc.isDestroyed()) {
    return undefined;
  }
  const loaded = guests.get(wc.id)?.mainDocument;
  if (loaded === undefined) {
    return undefined;
  }
  const { url } = loaded;
  const shows = loaded.isChallenge ? "challenge" : await pageShows(wc);
  if (shows === "challenge") {
    return { documentId: loaded.id, reason: "challenge", url };
  }
  if (shows === "puzzle") {
    return { reason: "challenge", url };
  }
  return loaded.status === 429 ? { reason: "rate-limit", url } : undefined;
}

/**
 * Whether a page that was a human check has given way to the site: another
 * document of the same site's is up, loaded, with something on it, and is
 * neither a check nor a refusal. A page that could not be read has not.
 */
export async function humanCheckPassed(
  wc: WebContents,
  check: { documentId: number; url: string },
): Promise<boolean> {
  const loaded = guests.get(wc.id)?.mainDocument;
  if (
    loaded === undefined ||
    loaded.id === check.documentId ||
    loaded.isChallenge ||
    REFUSED.has(loaded.status) ||
    Date.now() - loaded.committedAt < PASSED_AFTER_MS ||
    siteOf(loaded.url) !== siteOf(check.url) ||
    wc.isLoadingMainFrame()
  ) {
    return false;
  }
  const shows = await pageShows(wc);
  // Read again: the page may have moved on while it was asked.
  return shows === "content" && guests.get(wc.id)?.mainDocument === loaded;
}

const siteOf = (url: string) =>
  registrableDomainOf(URL.parse(url)?.hostname ?? "");

/** What the page shows, or undefined when it did not say in time. */
async function pageShows(
  wc: WebContents,
): Promise<(typeof PAGE_SHOWS)[number] | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const said = await Promise.race([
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
  return PAGE_SHOWS.find((each) => each === said);
}
