import { z } from "zod";

import { type StoreId } from "../schemas/store-id";
import { type BrowserConfig, type BrowserTargetId } from "../types";
import { onSameSite } from "./apps/same-site";
import { pageOfTab, tabsActedInBy } from "./tab-activity";

/**
 * The requests an agent's command started in the page, so the read after it
 * sees what they brought back.
 *
 * agent-browser's actions return once their input is delivered, which is
 * before a save or a filter has its answer. The wrapper marks when a command
 * that can change the page runs (`watchPageRequests`), the CDP bridge, which
 * every event agent-browser hears passes through, notes the requests the page
 * starts from then on (`notePageEvent`), and the next command that reads the
 * page is held until they have finished and the page has drawn
 * (`holdForPageRequests`). What ends the hold is the page's own progress, so
 * it is as long as the computer and the network make it; a time only bounds
 * it, and a read that ran into the bound names what was still loading.
 */

/**
 * The latest a read is held to, from the end of the command before it. Of the
 * waits agents typed after an action that were met, the action included, half
 * took under 1.2 seconds and nine in ten under 3.3, some 0.3 of that the
 * commands' own start. Past this the read runs and says what it ran without.
 */
export const HOLD_LIMIT_MS = 3000;

/** The most requests kept for a session at once; a page starting more has the rest left out. */
const MAX_REQUESTS = 200;

/** How many requests a line names, the earliest first; past that it counts them. */
export const MAX_NAMED_REQUESTS = 3;

/** The most failures a session is remembered to have been told of; past it the oldest is forgotten. */
export const MAX_TOLD_FAILURES = 200;

/** The methods that only read, so one that keeps failing says nothing new. */
const READING_METHODS = new Set(["GET", "HEAD"]);

/** Longest a request's address is written. */
const MAX_ADDRESS_CHARS = 120;

const MAX_METHOD_CHARS = 16;

/**
 * The requests that bring a page what it shows. Pictures, styles and beacons
 * are left out, and so are web sockets and event sources, which stay open by
 * design.
 */
const COUNTED_TYPES = new Set(["Document", "Fetch", "Script", "XHR"]);

/** The counted requests whose failure is told: a script that fails to load is usually an ad or a tracker. */
const TOLD_TYPES = new Set(["Document", "Fetch", "XHR"]);

/** The most page loads kept for the next bash result to store; past it the oldest is dropped. */
const MAX_PAGE_LOADS = 50;

/**
 * How long a page went on loading after a command that changed it, beside when
 * the agent next used the page. Read from chats later, to see how much of a
 * wait after an action the page needed; the agent is never told.
 */
export const PageLoadSchema = z.object({
  /** The agent-browser subcommand. */
  after: z.string(),
  /**
   * Milliseconds from the command's return to the end of the last request it
   * started. Absent where none ended in that time: it started none, or they
   * were done when it returned.
   */
  loadedMs: z.number().optional(),
  /** How many of its requests were still in flight at `nextMs`. */
  loading: z.number().optional(),
  /** Milliseconds from its return to the session's next agent-browser command, or to the end of the bash call. */
  nextMs: z.number(),
});

interface PageRequest {
  /** Its method and address, its host named whichever page it came from. */
  address: string;
  /** Whether it changes data on the page's own site, where each failure is news: a save tried twice failed twice. */
  changesOwnSite: boolean;
  /** Whether the agent has moved on from it, by its next command after a read was told of it or by a wait of its own, after which only its failure is news. */
  earlier: boolean;
  /** Whether its failure is already noted, from its answer's status. */
  failed: boolean;
  name: string;
  targetId: BrowserTargetId;
  /** Whether a read already went ahead without it, after which none is held for it. */
  told: boolean;
  type: string;
}

interface FailedRequest extends Pick<
  PageRequest,
  "address" | "changesOwnSite" | "name" | "targetId"
> {
  /** The answer's status; undefined where none came. */
  status: number | undefined;
}

interface Watch {
  /** When a read stops being held: infinite while the command runs, and past once nothing is to be held for. */
  deadline: number;
  failed: FailedRequest[];
  /** The requests in flight, by the CDP session they came on and their id in it. */
  loading: Map<string, PageRequest>;
  /** The page loads that are over and no bash result has stored yet, the oldest first. */
  loads: z.output<typeof PageLoadSchema>[];
  /** The load the last command started, until the session's next command. */
  load:
    | { after: string; endedAt: number | undefined; returnedAt: number }
    | undefined;
  /** Told whenever a request ends or the page is left. */
  onChange: (() => void) | undefined;
  /**
   * Whether the command opened a page. A read waits for what the page loads
   * for itself, and none of that failing is told: much of it is ads.
   */
  opensPage: boolean;
  /** Whether the page went to another document since the command returned, which no read has waited for yet. */
  pageLeft: boolean;
  /** The page the command acted in; undefined until it has. */
  targetId: BrowserTargetId | undefined;
  /** The failures the session was told of by name, the oldest first, each by its request's address and status. */
  toldFailures: Set<string>;
  /** Whether a request has ended that the page may not have drawn the answer of. */
  undrawn: boolean;
}

const watches = new Map<StoreId.Session, Watch>();

/**
 * Notes the requests the session's page starts, from now until a read has
 * waited for them. Called before a command that can change the page; the
 * returned function is called once the command has returned. `mayOnlyRead` is
 * for a script, which clicks a button or only looks: one that started no
 * request while it ran is taken to have looked, and what the page starts of
 * its own accord after it holds nothing. `opensPage` is for a command that
 * goes to another document: one that fills itself in once it has loaded is
 * still blank when the command returns.
 */
export function watchPageRequests(
  sessionId: StoreId.Session,
  {
    after,
    mayOnlyRead = false,
    opensPage = false,
  }: { after: string; mayOnlyRead?: boolean; opensPage?: boolean },
): () => void {
  const watch: Watch = watches.get(sessionId) ?? {
    deadline: 0,
    failed: [],
    load: undefined,
    loading: new Map(),
    loads: [],
    onChange: undefined,
    opensPage: false,
    pageLeft: false,
    targetId: undefined,
    toldFailures: new Set(),
    undrawn: false,
  };
  watches.set(sessionId, watch);
  watch.deadline = Number.POSITIVE_INFINITY;
  watch.opensPage = opensPage;
  watch.targetId = undefined;
  for (const request of watch.loading.values()) {
    request.earlier = request.told;
  }
  return () => {
    watch.targetId = pageActedIn(sessionId);
    watch.deadline = Date.now() + HOLD_LIMIT_MS;
    watch.pageLeft = false;
    for (const [key, request] of watch.loading) {
      if (request.targetId !== watch.targetId) {
        watch.loading.delete(key);
      }
    }
    watch.failed = watch.failed.filter(
      ({ targetId }) => targetId === watch.targetId,
    );
    if (mayOnlyRead && !hasUntold(watch) && !watch.undrawn) {
      watch.deadline = 0;
      return;
    }
    watch.load = { after, endedAt: undefined, returnedAt: Date.now() };
  };
}

/** Ends the load the session's last command started, when its next one begins. */
export function endPageLoad(sessionId: StoreId.Session): void {
  const watch = watches.get(sessionId);
  if (watch?.load === undefined) {
    return;
  }
  const { after, endedAt, returnedAt } = watch.load;
  const loading = [...watch.loading.values()].filter(
    (request) => !request.earlier,
  ).length;
  watch.loads.push({
    after,
    ...(endedAt === undefined ? {} : { loadedMs: endedAt - returnedAt }),
    ...(loading === 0 ? {} : { loading }),
    nextMs: Date.now() - returnedAt,
  });
  watch.loads.splice(0, watch.loads.length - MAX_PAGE_LOADS);
  watch.load = undefined;
}

/** The session's page loads since this was last asked, for a bash result to store as it ends. */
export function takePageLoads(
  sessionId: StoreId.Session,
): z.output<typeof PageLoadSchema>[] {
  endPageLoad(sessionId);
  return watches.get(sessionId)?.loads.splice(0) ?? [];
}

/**
 * Neither holds a read for what is in flight nor names it: the agent waited
 * for what it named, and it came. A failure among it is still told.
 */
export function endPageRequestHold(sessionId: StoreId.Session): void {
  const watch = watches.get(sessionId);
  if (watch !== undefined) {
    watch.deadline = 0;
    for (const request of watch.loading.values()) {
      request.earlier = true;
      request.told = true;
    }
  }
}

/** Drops a session's requests, as when its connection to the browser closes. */
export function forgetPageRequests(
  sessionId: StoreId.Session,
  targetId?: BrowserTargetId,
): void {
  const watch = watches.get(sessionId);
  if (watch === undefined) {
    return;
  }
  for (const [key, request] of watch.loading) {
    if (targetId === undefined || request.targetId === targetId) {
      watch.loading.delete(key);
    }
  }
  watch.onChange?.();
}

/** One event the bridge sends the session's agent-browser from a page. */
export function notePageEvent(
  sessionId: StoreId.Session,
  {
    event,
    pageAddress,
    pageSession,
    targetId,
  }: {
    event: { method: string; params: unknown; sessionId: string };
    /** The address the page is at, which a request to the same origin is named without. */
    pageAddress: () => string | undefined;
    /** The CDP session of the page itself; an event on another is from a frame of it. */
    pageSession: string;
    targetId: BrowserTargetId;
  },
): void {
  const watch = watches.get(sessionId);
  if (watch === undefined) {
    return;
  }
  // The bridge passes on what the guest's debugger sent, which is Chrome's
  // own shape for the method; only the fields read here are named.
  const params = event.params as {
    blockedReason?: string;
    canceled?: boolean;
    errorText?: string;
    frame?: { parentId?: string };
    loaderId?: string;
    request?: { method: string; url: string };
    requestId?: string;
    response?: { mimeType: string; status: number };
    type?: string;
  };
  if (event.method === "Page.frameNavigated") {
    // The page itself went to another document, and what it was loading went
    // with it. The new one's loading is waited for when the command running
    // is the one that opened it; the navigation's waits cover any other.
    if (
      event.sessionId === pageSession &&
      params.frame?.parentId === undefined &&
      (watch.targetId === undefined || watch.targetId === targetId)
    ) {
      const isOpening =
        watch.opensPage && watch.deadline === Number.POSITIVE_INFINITY;
      if (!isOpening) {
        watch.pageLeft ||= Date.now() < watch.deadline;
        watch.deadline = 0;
      }
      forgetPageRequests(sessionId, targetId);
    }
    return;
  }
  if (params.requestId === undefined) {
    return;
  }
  const key = `${event.sessionId} ${params.requestId}`;
  if (event.method === "Network.requestWillBeSent") {
    const { request, type } = params;
    if (request === undefined || type === undefined) {
      return;
    }
    const redirected = watch.loading.get(key);
    // A worker's own script, which no document loads, starts on the page's
    // session and never finishes there: only the worker's hears that it has.
    const isWorkerScript = type === "Script" && params.loaderId === "";
    const counts =
      Date.now() < watch.deadline &&
      (watch.targetId === undefined || watch.targetId === targetId) &&
      COUNTED_TYPES.has(type) &&
      !isWorkerScript &&
      /^https?:/i.test(request.url) &&
      watch.loading.size < MAX_REQUESTS;
    if (redirected !== undefined || counts) {
      const page = pageAddress();
      watch.loading.set(key, {
        address: pageRequestName(request, undefined),
        changesOwnSite:
          !READING_METHODS.has(request.method.toUpperCase()) &&
          onSameSite(URL.parse(request.url)?.hostname ?? "", page ?? ""),
        earlier: redirected?.earlier ?? false,
        failed: false,
        name: pageRequestName(request, page),
        targetId,
        told: redirected?.told ?? false,
        type,
      });
    }
    return;
  }
  const request = watch.loading.get(key);
  if (request === undefined) {
    return;
  }
  const fail = (status: number | undefined) => {
    if (!request.failed && !watch.opensPage && TOLD_TYPES.has(request.type)) {
      const { address, changesOwnSite, name } = request;
      watch.failed.push({ address, changesOwnSite, name, status, targetId });
    }
    request.failed = true;
  };
  switch (event.method) {
    case "Network.loadingFailed": {
      // Neither a request the page gave up on nor one a blocker or the
      // page's own policy stopped is a failure of the site's.
      const stopped =
        params.canceled === true ||
        params.blockedReason !== undefined ||
        params.errorText === "net::ERR_ABORTED" ||
        params.errorText?.startsWith("net::ERR_BLOCKED_BY_") === true;
      if (!stopped) {
        fail(undefined);
      }
      break;
    }
    case "Network.loadingFinished": {
      break;
    }
    case "Network.responseReceived": {
      const { response } = params;
      if (response !== undefined && response.status >= 400) {
        fail(response.status);
      }
      // A stream of events stays open by design, as an event source does.
      if (response?.mimeType !== "text/event-stream") {
        return;
      }
      break;
    }
    default: {
      return;
    }
  }
  watch.loading.delete(key);
  watch.undrawn ||= !request.told;
  if (watch.load !== undefined && !request.earlier) {
    watch.load.endedAt = Date.now();
  }
  watch.onChange?.();
}

/**
 * Holds a command that reads the page until the requests the command before
 * it started have finished and the page has drawn after the last of them. A
 * page that starts another as it does so is waited for again. Resolves at
 * once when the command started none. `loading` names what the hold ended
 * without, and `leftPage` says the page went to another document since that
 * command returned: ahead of the hold too, where the wait for the document
 * may have been answered by the one before it.
 */
export async function holdForPageRequests({
  browser,
  sessionId,
  signal,
}: {
  browser: Pick<BrowserConfig, "sendCommand">;
  sessionId: StoreId.Session;
  signal?: AbortSignal;
}): Promise<{ leftPage: boolean; loading: string[] }> {
  const watch = watches.get(sessionId);
  if (
    watch?.targetId === undefined ||
    watch.targetId !== pageActedIn(sessionId)
  ) {
    return { leftPage: false, loading: [] };
  }
  const { targetId } = watch;
  const left = Math.max(0, watch.deadline - Date.now());
  let over = left === 0 || signal?.aborted === true;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const ended = new Promise<void>((resolve) => {
    const end = () => {
      over = true;
      resolve();
    };
    limit = setTimeout(end, left);
    signal?.addEventListener("abort", end, { once: true });
  });
  const holds = () => !over && !watch.pageLeft;
  try {
    while (holds() && (watch.undrawn || hasUntold(watch))) {
      while (holds() && hasUntold(watch)) {
        await Promise.race([
          ended,
          new Promise<void>((resolve) => {
            watch.onChange = resolve;
          }),
        ]);
      }
      if (holds()) {
        watch.undrawn = false;
        await Promise.race([
          ended,
          browser
            .sendCommand(targetId, "Runtime.evaluate", {
              awaitPromise: true,
              expression: drawnScript(left),
            })
            .catch(() => undefined),
        ]);
      }
    }
  } finally {
    clearTimeout(limit);
    watch.onChange = undefined;
  }
  const loading = [...watch.loading.values()]
    .filter((request) => !request.earlier)
    .map((request) => {
      request.told = true;
      return request.name;
    });
  // Only the first read after a change is held, and what the page starts
  // from here on is its own.
  watch.deadline = 0;
  watch.undrawn = false;
  const leftPage = watch.pageLeft;
  watch.pageLeft = false;
  return { leftPage, loading };
}

/**
 * The session's requests that failed since this was last asked, in the page it
 * is in. One that fails the same way again is left out, as a page's own polling
 * does for as long as it is open, unless it changes data on the page's site.
 */
export function takeFailedPageRequests(
  sessionId: StoreId.Session,
): { name: string; status: number | undefined }[] {
  const watch = watches.get(sessionId);
  if (watch === undefined) {
    return [];
  }
  const { toldFailures } = watch;
  const targetId = pageActedIn(sessionId);
  const seen = new Set<string>();
  const failed = watch.failed.splice(0).filter((request) => {
    const key = failureKey(request);
    if (
      request.targetId !== targetId ||
      seen.has(key) ||
      (toldFailures.has(key) && !request.changesOwnSite)
    ) {
      return false;
    }
    seen.add(key);
    return true;
  });
  // The rest are only counted in the line, so each is still to be told.
  for (const request of failed.slice(0, MAX_NAMED_REQUESTS)) {
    toldFailures.add(failureKey(request));
  }
  for (const key of toldFailures) {
    if (toldFailures.size <= MAX_TOLD_FAILURES) {
      break;
    }
    toldFailures.delete(key);
  }
  return failed;
}

function failureKey({ address, status }: FailedRequest): string {
  return `${address} ${status ?? ""}`;
}

/**
 * A request as an agent is told of it: its method and where it went, with no
 * query, fragment or credentials, the host left out when it is the page's
 * own. The page chooses both, so each is cut and spelled as a parsed address
 * is, where a space or a quote cannot stand.
 */
export function pageRequestName(
  { method, url }: { method: string; url: string },
  pageAddress: string | undefined,
): string {
  const verb = method.replaceAll(/[^\w.-]/g, "").slice(0, MAX_METHOD_CHARS);
  const address = URL.parse(url);
  if (address === null) {
    return `${verb || "?"} (unreadable address)`;
  }
  // Past a `;` a path has parameters, a session's id among them.
  const [path = "/"] = address.pathname.split(";");
  const place =
    address.origin === (pageAddress && URL.parse(pageAddress)?.origin)
      ? path
      : `${address.host}${path}`;
  return `${verb || "?"} ${place.length > MAX_ADDRESS_CHARS ? `${place.slice(0, MAX_ADDRESS_CHARS)}…` : place}`;
}

/** Whether a request is in flight that no read went ahead without. */
function hasUntold(watch: Watch): boolean {
  return [...watch.loading.values()].some((request) => !request.told);
}

function pageActedIn(sessionId: StoreId.Session): BrowserTargetId | undefined {
  const [tab] = tabsActedInBy(sessionId);
  return tab === undefined ? undefined : pageOfTab(tab);
}

/**
 * Resolves once the page has worked through what it had to do and drawn it.
 * A page may render what a request brought in slices spread over several
 * frames, more of them the slower the computer, so a frame alone can come
 * ahead of it: the browser calls an idle callback only when the page has no
 * task left to run. Of the two animation frames after that, the first runs
 * ahead of a drawing and the second after it. A page that is hidden draws
 * none, and there a turn of its timers is what is left to wait for.
 */
function drawnScript(limitMs: number): string {
  return `new Promise((done) => {
  const drawn = () => done();
  setTimeout(drawn, ${limitMs});
  if (document.visibilityState === "hidden") setTimeout(drawn);
  else requestIdleCallback(() => requestAnimationFrame(() => requestAnimationFrame(drawn)));
})`;
}
