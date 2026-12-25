import { holdsBackModels } from "@/shared/billing-account";
import { type PlatformRefusal } from "@instrument-org/ai-gateway/electron";
import { sleep } from "radashi";

import { type FeatureAvailability } from "../platform-api/contract";
import { getToken } from "../platform-api/utils";

type HostedFeature = "decisions" | "dictation" | "images" | "models" | "search";

type Features = Partial<Record<HostedFeature, FeatureAvailability>> & {
  search?: { forEveryModel?: boolean };
};

/** The account as the billing status gives it, as far as this reads it. */
type Account = { state: string };

/** How long `readAccountState` waits on the platform's answer. */
const STATUS_DEADLINE_MS = 5000;

/** The least time between the status reads a refusal asks for. */
const REFUSAL_READ_GAP_MS = 30_000;

let last:
  | {
      account: Account | undefined;
      features: Features;
      token: null | string | undefined;
    }
  | undefined;
let lastRefusalAt = 0;
let lastRefusalRead = 0;
let readStatus: (() => Promise<{ account: Account }>) | undefined;

/** Who hears each status read recorded (`onHostedFeaturesRecorded`). */
const recordedListeners = new Set<() => void>();

/**
 * What the platform last said would run, from the last billing status
 * read. Kept per sign-in, so another account's answer never stands in.
 */
export function recordHostedFeatures(
  features: Features | undefined,
  account?: Account,
) {
  last = { account, features: features ?? {}, token: getToken() };
  for (const listener of recordedListeners) {
    listener();
  }
}

/** Hears each status read `recordHostedFeatures` records, until the answer is called. */
export function onHostedFeaturesRecorded(listener: () => void): () => void {
  recordedListeners.add(listener);
  return () => {
    recordedListeners.delete(listener);
  };
}

/**
 * When the next usage window the platform named for this sign-in comes
 * back, after which `isHostedFeatureAvailable` answers otherwise for its
 * feature; undefined where none is waited for.
 */
export function nextHostedFeatureReset(now = Date.now()): number | undefined {
  if (!last || last.token !== getToken()) {
    return undefined;
  }
  const resets = Object.values(last.features)
    .flatMap((availability) =>
      !availability.available &&
      availability.code === "usage-limit-exceeded" &&
      availability.resetsAt
        ? [Date.parse(availability.resetsAt)]
        : [],
    )
    .filter((at) => at > now);
  return resets.length > 0 ? Math.min(...resets) : undefined;
}

/**
 * How to read the billing status again, for a refusal to refresh what is
 * known and for `readAccountState` to ask; the status route records what it
 * reads.
 */
export function setHostedFeaturesReader(
  read: () => Promise<{ account: Account }>,
) {
  readStatus = read;
}

/**
 * The account's `state` (`holdsBackModels` reads one), asked of the platform
 * now rather than taken from the last read, which a plan chosen since would
 * make wrong. `signed-out` with no account, and undefined when the platform
 * gives no answer in time.
 */
export async function readAccountState(): Promise<string | undefined> {
  const token = getToken();
  if (!token) {
    return "signed-out";
  }
  const status = await Promise.race([
    readStatus?.().catch(() => undefined),
    sleep(STATUS_DEADLINE_MS),
  ]);
  return status && getToken() === token ? status.account.state : undefined;
}

/**
 * The account's `state` as the last status read for this sign-in gave it,
 * undefined before one.
 */
export function lastReadAccountState(): string | undefined {
  return last?.token === getToken() ? last?.account?.state : undefined;
}

/**
 * Whether the last status read for this sign-in found an account that can't
 * run Instrument's models; false before one. For a read too frequent to ask
 * the platform each time.
 */
export function lastReadHeldBackModels(): boolean {
  const state = lastReadAccountState();
  return state !== undefined && holdsBackModels({ state });
}

/**
 * Whether the platform would serve `feature` now, as it last said: false
 * while it is refused, until a usage window it named comes back. Undefined
 * before anything has been heard for this sign-in.
 */
export function isHostedFeatureAvailable(
  feature: HostedFeature,
  now = Date.now(),
) {
  if (!last || last.token !== getToken()) {
    return undefined;
  }
  const availability = last.features[feature];
  if (!availability) {
    return undefined;
  }
  if (availability.available) {
    return true;
  }
  const resetsAt = availability.resetsAt
    ? Date.parse(availability.resetsAt)
    : Number.NaN;
  return availability.code === "usage-limit-exceeded" && resetsAt <= now;
}

/**
 * Whether a search from a model on the person's own provider should go
 * through the platform's search: signed in, the platform's switch for it on,
 * and search available, as the last status read for this sign-in said.
 * False whenever any of that is unknown, so a missing or stale read leaves
 * the provider's search in place.
 */
export function isPlatformSearchForEveryModel(now = Date.now()) {
  return (
    Boolean(getToken()) &&
    last?.features.search?.forEveryModel === true &&
    isHostedFeatureAvailable("search", now) === true
  );
}

/**
 * A hosted request the platform turned away for the account's plan is news
 * about what runs, so the status is read again, at most every 30 seconds.
 */
export function noteHostedRefusal(refusal: PlatformRefusal, now = Date.now()) {
  if (
    refusal.code !== "subscription-required" &&
    refusal.code !== "usage-limit-exceeded"
  ) {
    return;
  }
  lastRefusalAt = now;
  if (!readStatus || now - lastRefusalRead < REFUSAL_READ_GAP_MS) {
    return;
  }
  lastRefusalRead = now;
  readStatus().catch(() => undefined);
}

/** When the platform last turned a request away for the account's plan. */
export function lastHostedRefusalAt() {
  return lastRefusalAt;
}
