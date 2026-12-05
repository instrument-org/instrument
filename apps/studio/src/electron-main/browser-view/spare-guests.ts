import type { MemoryLevel } from "@instrument-org/workspace/electron";

/** How long after a window's page comes up, or its spare goes, the next spare starts. */
export const SPARE_DELAY_MS = 4000;
/** How often the memory level is read while a spare stands, or waits on it to start. */
export const SPARE_MEMORY_CHECK_MS = 30_000;

/**
 * Whether windows keep a spare at all: always, unless the app was launched
 * with `DISABLE_SPARE_PAGE_GUEST=true`, which rules a spare out when a page
 * misbehaves.
 */
export function keepsSparePage(): boolean {
  return process.env.DISABLE_SPARE_PAGE_GUEST !== "true";
}

/**
 * The spare guest each window keeps started for its next page tab, and when
 * one is started. None is at launch: a window's first spare starts a few
 * seconds after a page of its comes up, and the next a few seconds after a
 * tab took the last. One starts only while the system's memory level is
 * normal, and a spare standing when it stops being so is closed, since
 * nothing else would ever put it to sleep or unload it.
 */
export function createSpareGuests<Host, Target, Profile>({
  close,
  isOn,
  mayHost,
  memoryLevel,
  start,
}: {
  close: (spare: Target) => void;
  /** Whether spares are kept at all. */
  isOn: () => boolean;
  /** Whether a window keeps one: a window of the person's, still open. */
  mayHost: (host: Host) => boolean;
  memoryLevel: () => Promise<MemoryLevel>;
  start: (host: Host, profile: Profile) => Target;
}) {
  const kept = new Map<
    Host,
    {
      profile: Profile;
      spare: null | Target;
      timer: NodeJS.Timeout | undefined;
    }
  >();
  let memoryTimer: NodeJS.Timeout | undefined;

  /** A reading that fails counts as short of memory, as that is when one likeliest fails. */
  const isMemoryNormal = () =>
    memoryLevel().then(
      (level) => level === "normal",
      () => false,
    );

  const watchMemory = () => {
    memoryTimer ??= setInterval(() => {
      const standing = [...kept.values()].flatMap(({ spare }) =>
        spare === null ? [] : [spare],
      );
      if (standing.length === 0) {
        clearInterval(memoryTimer);
        memoryTimer = undefined;
        return;
      }
      void isMemoryNormal().then((normal) => {
        if (!normal) {
          // Each closing has its window start another (`left`), which waits
          // on the level.
          standing.forEach(close);
        }
      });
    }, SPARE_MEMORY_CHECK_MS);
  };

  const startFor = async (host: Host) => {
    const window = kept.get(host);
    if (!window || window.spare !== null || !isOn() || !mayHost(host)) {
      return;
    }
    const normal = await isMemoryNormal();
    if (kept.get(host) !== window || window.spare !== null) {
      return;
    }
    if (!normal) {
      startLater(host, SPARE_MEMORY_CHECK_MS);
      return;
    }
    window.spare = start(host, window.profile);
    watchMemory();
  };

  const startLater = (host: Host, afterMs: number) => {
    const window = kept.get(host);
    if (!window) {
      return;
    }
    clearTimeout(window.timer);
    window.timer = setTimeout(() => {
      window.timer = undefined;
      void startFor(host);
    }, afterMs);
  };

  return {
    /** A window closed: its spare goes with it, and no other starts. */
    hostGone(host: Host) {
      clearTimeout(kept.get(host)?.timer);
      kept.delete(host);
    },
    /**
     * A page came up in a window, on the browser profile its spare is to
     * open: one starts before long, unless one stands.
     */
    keepReady(host: Host, profile: Profile) {
      if (!isOn() || !mayHost(host)) {
        return;
      }
      const window = kept.get(host);
      if (window) {
        window.profile = profile;
      } else {
        kept.set(host, { profile, spare: null, timer: undefined });
      }
      if (kept.get(host)?.spare === null) {
        startLater(host, SPARE_DELAY_MS);
      }
    },
    /** A spare is one no longer, a tab's now or gone: its window starts another before long. */
    left(spare: Target) {
      for (const [host, window] of kept) {
        if (window.spare === spare) {
          window.spare = null;
          startLater(host, SPARE_DELAY_MS);
        }
      }
    },
  };
}
