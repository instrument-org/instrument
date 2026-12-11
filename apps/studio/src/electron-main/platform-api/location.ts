import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import {
  type ApproximateLocation,
  ApproximateLocationSchema,
} from "@instrument-org/workspace/electron";
import { powerMonitor } from "electron";

/** How long one lookup stands before the next asks again. */
export const LOCATION_KEPT_MS = 60 * 60 * 1000;

/** How long a lookup waits on the platform before giving up. */
const LOOKUP_TIMEOUT_MS = 10_000;

/** What the platform said: a place, or that it found none (a 204). */
export type Looked = ApproximateLocation | "none";

/**
 * The approximate location, looked up at most once an hour and kept only in
 * memory: never written anywhere. `forget` drops it, so the next ask looks
 * again; the app calls it when the computer wakes from sleep, since a trip
 * usually starts with a closed lid. A lookup that failed is not kept, so the
 * next ask tries again. Asks that arrive while one is on its way share it.
 */
export function createLocationCache({
  keptMs = LOCATION_KEPT_MS,
  lookUp,
  now = Date.now,
}: {
  keptMs?: number;
  /** Throws when the platform could not be asked or answered badly. */
  lookUp: () => Promise<Looked>;
  now?: () => number;
}) {
  let kept: undefined | { at: number; looked: Looked };
  let onItsWay: Promise<Looked> | undefined;
  // Bumped by `forget`, so a lookup started before it is not kept after it.
  let generation = 0;
  return {
    async get(): Promise<ApproximateLocation | undefined> {
      if (kept && now() - kept.at < keptMs) {
        return kept.looked === "none" ? undefined : kept.looked;
      }
      if (!onItsWay) {
        const started = generation;
        const looking = lookUp().finally(() => {
          if (onItsWay === looking) {
            onItsWay = undefined;
          }
        });
        onItsWay = looking;
        void looking
          .then((looked) => {
            if (started === generation) {
              kept = { at: now(), looked };
            }
          })
          .catch(() => undefined);
      }
      try {
        const looked = await onItsWay;
        return looked === "none" ? undefined : looked;
      } catch {
        return undefined;
      }
    },
    /**
     * What the last lookup found while it stands, without asking the
     * platform: undefined when there is none to read.
     */
    kept(): Looked | undefined {
      return kept && now() - kept.at < keptMs ? kept.looked : undefined;
    },
    forget() {
      generation++;
      kept = undefined;
      onItsWay = undefined;
    },
  };
}

/** One `GET /location` on the platform API. */
async function lookUpOnPlatform(): Promise<Looked> {
  const response = await fetch(`${platformApiBaseUrl()}/location`, {
    headers: getPlatformApiHeaders(),
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (response.status === 204) {
    return "none";
  }
  if (!response.ok) {
    throw new Error(`Location lookup failed with status ${response.status}`);
  }
  const parsed = ApproximateLocationSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Location lookup returned an unexpected response");
  }
  return Object.keys(parsed.data).length > 0 ? parsed.data : "none";
}

const cache = createLocationCache({ lookUp: lookUpOnPlatform });
let watchingSleep = false;

/**
 * The person's approximate location as the platform finds it from this
 * computer's internet address, kept for an hour and forgotten when the
 * computer wakes; undefined when there is none or the platform could not be
 * reached.
 */
export function approximateLocation(): Promise<
  ApproximateLocation | undefined
> {
  watchSleep();
  return cache.get();
}

/** What the last lookup found, if it still stands; never asks the platform. */
export function keptApproximateLocation(): Looked | undefined {
  watchSleep();
  return cache.kept();
}

function watchSleep() {
  if (!watchingSleep) {
    watchingSleep = true;
    powerMonitor.on("resume", () => {
      cache.forget();
    });
  }
}
