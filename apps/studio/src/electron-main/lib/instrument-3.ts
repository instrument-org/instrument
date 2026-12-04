/**
 * Instrument 3.0 ships on macOS under a new bundle identifier, and Squirrel.Mac
 * installs an update only when it satisfies the running app's designated
 * requirement, which names the identifier. So no 2.x Mac build can update
 * itself to 3.0, and 3.0's Mac feeds are in the releases bucket's `mac/`
 * folder on instrument.work, which no 2.x updater reads. This build reads that
 * folder's feed for its channel, and once it lists a 3.x release, the Update
 * pill's slot offers the download with the steps to install it by hand.
 *
 * Before 3.0 is published the feed is missing or lists nothing newer, and
 * nothing shows.
 */
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { publisher } from "@/electron-main/rpc/publisher";
import { APP_BUNDLE_ID } from "@instrument-org/shared";
import { app } from "electron";
import ms from "ms";
import semver from "semver";

import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("Instrument3");

/** Where 3.0's Mac feeds are, one `<channel>-mac.yml` per channel. */
export const INSTRUMENT_3_MAC_FEED_URL = "https://releases.instrument.work/mac";

/** The download page, which hands a Mac the 3.0 DMG. */
export const INSTRUMENT_3_DOWNLOAD_URL = "https://instrument.work/download";

/**
 * The download page for `channel`. The page hands out the stable build unless
 * `channel` names another, so a beta or alpha build is sent to its own.
 */
export function instrument3DownloadUrl(channel: string): string {
  if (channel === "latest") {
    return INSTRUMENT_3_DOWNLOAD_URL;
  }
  const url = new URL(INSTRUMENT_3_DOWNLOAD_URL);
  url.searchParams.set("channel", channel);
  return url.href;
}

/**
 * The service's notice that says the same to every Mac build before 3.0. A
 * build that reads the feed itself leaves it out of the bell, so the person
 * is asked once, by the pill, and only once 3.0 is out.
 */
export const SERVICE_INSTRUMENT_3_NOTICE_ID = "download-instrument-3";

/** The Mac bundle identifier 3.0 changed, which Squirrel.Mac holds this build to. */
const IDENTIFIER_BEFORE_3 = "com.finalpoint.instrument";

const CHECK_INTERVAL_MS = ms("1 hour");
const CHECK_TIMEOUT_MS = ms("15 seconds");

/**
 * TEST SEAM, development runs only: `INSTRUMENT_3_FEED_URL=<folder url>` reads
 * the feeds from there, so the pill can be seen before 3.0 is out. A shipping
 * build never reads it.
 */
const TEST_FEED_URL = app.isPackaged
  ? undefined
  : process.env.INSTRUMENT_3_FEED_URL || undefined;

export type Instrument3Release = { downloadUrl: string; version: string };

let release: Instrument3Release | undefined;
let cardOpenedThisLaunch = false;

/** The feed for `channel` in a folder of Mac feeds. */
export function instrument3FeedUrl(
  channel: string,
  base = INSTRUMENT_3_MAC_FEED_URL,
): string {
  return `${base}/${channel}-mac.yml`;
}

/**
 * The version an update feed serves: the JSON the Mac feeds are merged into,
 * or electron-builder's YAML (`version:`).
 */
export function feedVersion(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "version" in parsed &&
      typeof parsed.version === "string"
    ) {
      return parsed.version;
    }
    return undefined;
  } catch {
    // Not JSON: electron-builder's YAML.
  }
  return /^version:\s*["']?([^"'\s]+)/m.exec(text)?.[1];
}

/**
 * The 3.x release a feed offers a build on `running`: one from 3.0 on and
 * newer than the running build, or nothing.
 */
export function instrument3Version(
  feedText: string,
  running: string,
): string | undefined {
  const version = semver.valid(feedVersion(feedText) ?? "");
  if (!version || semver.major(version) < 3) {
    return undefined;
  }
  return semver.gt(version, running) ? version : undefined;
}

/**
 * Whether this build reads 3.0's feed: a Mac build with the identifier from
 * before 3.0, shipped or in development with the test feed. A preview has an
 * identifier of its own and updates from its own feed, and a build with 3.0's
 * identifier updates from that feed by itself.
 */
export function readsInstrument3Feed(): boolean {
  return (
    process.platform === "darwin" &&
    APP_BUNDLE_ID === IDENTIFIER_BEFORE_3 &&
    (app.isPackaged || TEST_FEED_URL !== undefined)
  );
}

/** The 3.x release to offer, once the feed has listed one. */
export function instrument3Release(): Instrument3Release | null {
  return release ?? null;
}

/**
 * Whether the window may open the 3.0 card by itself: once per launch, in
 * whichever window asks first.
 */
export function claimInstrument3Card(): boolean {
  if (!release || cardOpenedThisLaunch) {
    return false;
  }
  cardOpenedThisLaunch = true;
  return true;
}

/** The channel the updater reads, so the feed matches what it would offer. */
function updaterChannel(): string {
  return getMachinePreferences().get("releaseChannel") || "latest";
}

/** The feed for the channel the updater reads. */
export function channelFeedUrl(): string {
  return instrument3FeedUrl(
    updaterChannel(),
    TEST_FEED_URL ?? INSTRUMENT_3_MAC_FEED_URL,
  );
}

/**
 * Reads the feed once. A feed that is missing or can't be read leaves things
 * as they are; a 3.x release, once seen, stays for the launch.
 */
export async function checkInstrument3Feed(): Promise<void> {
  const channel = updaterChannel();
  const url = channelFeedUrl();
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) {
      // A 404 is the usual answer until 3.0 is published.
      log.info(`${url} answered ${response.status.toString()}`);
      return;
    }
    const version = instrument3Version(await response.text(), app.getVersion());
    if (!version || release) {
      return;
    }
    log.info(`Instrument ${version} is out; offering the download`);
    release = { downloadUrl: instrument3DownloadUrl(channel), version };
    publisher.publish("notices.updated", null);
  } catch (error) {
    log.info(`Couldn't read ${url}`, error);
  }
}

/** Reads the feed at launch and every hour until it lists a 3.x release. */
export function startInstrument3Check() {
  if (!readsInstrument3Feed()) {
    return;
  }
  const check = () => {
    void checkInstrument3Feed().then(() => {
      if (!release) {
        setTimeout(check, CHECK_INTERVAL_MS);
      }
    });
  };
  check();
}
