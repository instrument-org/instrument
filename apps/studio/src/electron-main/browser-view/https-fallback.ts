/**
 * A public address typed without a scheme loads over `https` first, and over
 * `http` when that fails, as Chromium's `TypedNavigationUpgradeThrottle`
 * does: only for an address the address field gave `https` on its own
 * (`noteHttpsByDefault`), and only once. The `https` load falls back when it
 * fails to connect or its certificate is refused, or when no server has
 * answered it within {@link FALLBACK_DELAY_MS}. A redirect or a page
 * committing is an answer, and a failure of any other kind (the name not
 * found, the computer offline, the load stopped) leaves the failure as it is.
 *
 * Pure state over one tab's navigation events, which `manager.ts` feeds it.
 */

/** How long the `https` load has to be answered before `http` is tried, Chromium's delay. */
export const FALLBACK_DELAY_MS = 3000;

export interface HttpsFallbackDeps {
  clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
  /** Loads the address over `http` in the tab, as the person's typed load. */
  load: (url: string) => void;
  setTimer: (run: () => void, delay: number) => ReturnType<typeof setTimeout>;
  takeHttpsByDefault: (url: string) => boolean;
}

export interface HttpsFallback {
  /** The server answered the load: it redirected, or the page committed. */
  answered: () => void;
  failed: (url: string, errorCode: number) => void;
  /** The tab is gone. */
  forget: () => void;
  start: (url: string) => void;
}

/**
 * Chromium's net errors that `http` may do better on: a refused, reset,
 * closed or timed-out connection or TLS handshake (-100 to -199) and a
 * certificate refused (-200 to -299). Not a name that does not resolve or a
 * computer offline, which no scheme helps.
 */
function fallsBack(errorCode: number): boolean {
  return (
    errorCode <= -100 && errorCode >= -299 && !UNHELPED_ERRORS.has(errorCode)
  );
}

const UNHELPED_ERRORS = new Set([
  -105, // ERR_NAME_NOT_RESOLVED
  -106, // ERR_INTERNET_DISCONNECTED
  -137, // ERR_NAME_RESOLUTION_FAILED
]);

export function createHttpsFallback(deps: HttpsFallbackDeps): HttpsFallback {
  let pending:
    | { timer: ReturnType<typeof setTimeout>; url: string }
    | undefined;
  const stop = () => {
    if (pending) {
      deps.clearTimer(pending.timer);
      pending = undefined;
    }
  };
  const fallBack = () => {
    const url = pending && URL.parse(pending.url);
    stop();
    if (url) {
      url.protocol = "http:";
      deps.load(url.href);
    }
  };
  return {
    answered: stop,
    failed: (url, errorCode) => {
      const isPending =
        pending !== undefined &&
        URL.parse(url)?.href === URL.parse(pending.url)?.href;
      if (isPending && fallsBack(errorCode)) {
        fallBack();
      } else {
        stop();
      }
    },
    forget: stop,
    start: (url) => {
      stop();
      if (
        URL.parse(url)?.protocol === "https:" &&
        deps.takeHttpsByDefault(url)
      ) {
        pending = { timer: deps.setTimer(fallBack, FALLBACK_DELAY_MS), url };
      }
    },
  };
}
