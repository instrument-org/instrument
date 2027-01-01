import {
  currentPosition,
  locationAccess,
} from "@/electron-main/lib/mac-native";
import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import {
  type PersonLocation,
  PersonLocationSchema,
} from "@instrument-org/workspace/schemas";
import { powerMonitor } from "electron";
import { sleep } from "radashi";

/** How long one lookup stands before the next asks again. */
export const LOCATION_KEPT_MS = 60 * 60 * 1000;

/** How long the computer's own position stands, which moves with a laptop that is carried awake. */
const POSITION_KEPT_MS = 5 * 60 * 1000;

/** How long a lookup waits on the platform, or on the Mac, before giving up. */
const LOOKUP_TIMEOUT_MS = 10_000;

/** How long a yes on the card waits for the person to answer macOS's prompt. */
const SYSTEM_ANSWER_MS = 60_000;

/** What the platform said: a place, or that it found none (a 204). */
export type Looked = PersonLocation | "none";

/**
 * A location, looked up at most once in `keptMs` and kept only in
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
    async get(): Promise<PersonLocation | undefined> {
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
  const parsed = PersonLocationSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Location lookup returned an unexpected response");
  }
  return Object.keys(parsed.data).length > 0 ? parsed.data : "none";
}

/**
 * The Mac's own position. One it cannot find, or cannot name a place for, is
 * "none", so the asks that follow go to the internet address without waiting
 * on it again.
 */
async function lookUpOnMac(): Promise<Looked> {
  const found = await Promise.race([
    currentPosition().catch(() => undefined),
    sleep(LOOKUP_TIMEOUT_MS),
  ]);
  return found && (found.city ?? found.region ?? found.country) !== undefined
    ? found
    : "none";
}

const byAddress = createLocationCache({ lookUp: lookUpOnPlatform });
const byMac = createLocationCache({
  keptMs: POSITION_KEPT_MS,
  lookUp: lookUpOnMac,
});
let watchingSleep = false;

/**
 * Where the person's computer is: its own position where macOS already lets
 * the app have it, which this never asks for, and otherwise the platform's
 * estimate from its internet address, marked `canBeExact` while macOS has
 * not been asked. Undefined when neither finds a place.
 */
export async function personLocation(): Promise<PersonLocation | undefined> {
  watchSleep();
  const access =
    process.platform === "darwin"
      ? await locationAccess({ request: false }).catch(() => "denied" as const)
      : "unsupported";
  if (access !== "allowed") {
    byMac.forget();
    const estimate = await byAddress.get();
    return estimate && access === "not-asked"
      ? { ...estimate, canBeExact: true }
      : estimate;
  }
  return (await byMac.get()) ?? byAddress.get();
}

/**
 * Has macOS ask the person for the computer's location, once they agreed to
 * share it, where macOS has no answer yet. Over when they answer it or after a
 * minute, so a prompt left alone leaves the chat the estimate.
 */
export async function askMacForLocation(): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }
  await Promise.race([
    locationAccess({ request: true }).catch(() => undefined),
    sleep(SYSTEM_ANSWER_MS),
  ]);
}

/** What the last lookup found, if it still stands; never looks anything up. */
export function keptPersonLocation(): Looked | undefined {
  watchSleep();
  const position = byMac.kept();
  return position === undefined || position === "none"
    ? byAddress.kept()
    : position;
}

function watchSleep() {
  if (!watchingSleep) {
    watchingSleep = true;
    powerMonitor.on("resume", () => {
      byMac.forget();
      byAddress.forget();
    });
  }
}
