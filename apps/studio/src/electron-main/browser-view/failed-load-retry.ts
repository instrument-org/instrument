import { guests } from "./guest-registry";

/**
 * A page that failed to load reloads by itself while its failure notice is in
 * view and the computer is online, as Chrome's `NetErrorAutoReloader` does:
 * after 1s, 5s, 30s, 1m, 5m, 10m and then every 30m, the count starting over
 * when the failure changes. A tab not up holds its next reload until it is, and
 * an offline computer until it is online again; a navigation of anyone's
 * ends it, a retry's own aside. Never for a form's `POST`, an address that is
 * not `http` or `https`, or an error a reload does not fix (Chromium's
 * `ShouldAutoReload`).
 *
 * `createFailedLoadRetry` is pure state over one tab's navigation events,
 * which `manager.ts` feeds it.
 */

/** Chrome's delays before each reload of one failure (`GetNextReloadDelay`), the last repeating. */
const RETRY_DELAYS_MS = [
  1000, 5000, 30_000, 60_000, 300_000, 600_000, 1_800_000,
] as const;

/** How often an offline computer is checked for being online again. */
export const ONLINE_CHECK_MS = 5000;

type Timer = ReturnType<typeof setTimeout>;

/** Notes a guest's main-frame request's method, from the session's `onBeforeRequest`. */
export function noteMainFrameRequest(details: {
  method: string;
  resourceType: string;
  webContentsId?: number;
}): void {
  if (
    details.resourceType !== "mainFrame" ||
    details.webContentsId === undefined
  ) {
    return;
  }
  const record = guests.get(details.webContentsId);
  if (record) {
    record.mainFrameMethod = details.method;
  }
}

export interface FailedLoadRetryDeps {
  clearTimer: (timer: Timer) => void;
  isOnline: () => boolean;
  isShown: () => boolean;
  reload: () => void;
  setTimer: (run: () => void, delay: number) => Timer;
}

export interface FailedLoadRetry {
  /** The page committed: the failure is over. */
  committed: () => void;
  /** A main-frame load failed, its error page committed. */
  failed: (failure: { errorCode: number; method: string; url: string }) => void;
  /** The tab is gone. */
  forget: () => void;
  /** The tab was hidden. */
  hidden: () => void;
  /** The tab was shown. */
  shown: () => void;
  /**
   * A main-frame navigation started. Whether it is a retry's own, which
   * leaves the failure shown while it loads.
   */
  started: () => boolean;
  /** The load was stopped, the person's or a retry's own. */
  stopped: () => void;
}

/** Chromium's net errors a reload does not fix (`ShouldAutoReload`). */
const UNRETRIED_ERRORS = new Set([
  -20, // ERR_BLOCKED_BY_CLIENT
  -22, // ERR_BLOCKED_BY_ADMINISTRATOR
  -30, // ERR_BLOCKED_BY_CSP
  -33, // ERR_NETWORK_ACCESS_REVOKED
  -107, // ERR_SSL_PROTOCOL_ERROR
  -117, // ERR_BAD_SSL_CLIENT_AUTH_CERT
  -134, // ERR_SSL_CLIENT_AUTH_PRIVATE_KEY_ACCESS_DENIED
  -135, // ERR_SSL_CLIENT_AUTH_CERT_NO_PRIVATE_KEY
  -141, // ERR_SSL_CLIENT_AUTH_SIGNATURE_FAILED
  -150, // ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN
  -177, // ERR_SSL_CLIENT_AUTH_NO_COMMON_ALGORITHMS
  -302, // ERR_UNKNOWN_URL_SCHEME
  -338, // ERR_INVALID_AUTH_CREDENTIALS
  -379, // ERR_HTTP_RESPONSE_CODE_FAILURE
  -385, // ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS
  -390, // ERR_BLOCKED_IN_INCOGNITO_BY_ADMINISTRATOR
]);

export function retriesFailure({
  errorCode,
  method,
  url,
}: {
  errorCode: number;
  method: string;
  url: string;
}): boolean {
  const protocol = URL.parse(url)?.protocol;
  return (
    errorCode < 0 &&
    errorCode !== -3 && // ERR_ABORTED
    method === "GET" &&
    (protocol === "https:" || protocol === "http:") &&
    // Certificate errors, -200 to -299.
    !(errorCode <= -200 && errorCode > -300) &&
    !UNRETRIED_ERRORS.has(errorCode)
  );
}

export function createFailedLoadRetry(
  deps: FailedLoadRetryDeps,
): FailedLoadRetry {
  /** The failure being retried, and how many reloads it has had. */
  let failure: { errorCode: number; reloads: number; url: string } | undefined;
  let timer: Timer | undefined;
  /** A reload was asked for and its navigation has not started. */
  let reloadAsked = false;
  /** A reload's navigation is under way. */
  let reloading = false;

  const stopTimer = () => {
    if (timer !== undefined) {
      deps.clearTimer(timer);
      timer = undefined;
    }
  };
  const reset = () => {
    stopTimer();
    failure = undefined;
    reloadAsked = false;
    reloading = false;
  };
  const schedule = () => {
    stopTimer();
    if (!failure || reloading || reloadAsked || !deps.isShown()) {
      return;
    }
    if (!deps.isOnline()) {
      timer = deps.setTimer(schedule, ONLINE_CHECK_MS);
      return;
    }
    const delay =
      RETRY_DELAYS_MS[failure.reloads] ?? RETRY_DELAYS_MS.at(-1) ?? 0;
    timer = deps.setTimer(reload, delay);
  };
  const reload = () => {
    timer = undefined;
    if (!failure) {
      return;
    }
    if (!deps.isOnline()) {
      schedule();
      return;
    }
    failure.reloads++;
    reloadAsked = true;
    deps.reload();
  };

  return {
    committed: reset,
    failed: (next) => {
      reloading = false;
      reloadAsked = false;
      if (!retriesFailure(next)) {
        reset();
        return;
      }
      if (
        !failure ||
        failure.url !== next.url ||
        failure.errorCode !== next.errorCode
      ) {
        failure = { errorCode: next.errorCode, reloads: 0, url: next.url };
      }
      schedule();
    },
    forget: reset,
    hidden: stopTimer,
    shown: () => {
      if (timer === undefined) {
        schedule();
      }
    },
    started: () => {
      if (reloadAsked) {
        reloadAsked = false;
        reloading = true;
        stopTimer();
        return true;
      }
      reset();
      return false;
    },
    stopped: reset,
  };
}
