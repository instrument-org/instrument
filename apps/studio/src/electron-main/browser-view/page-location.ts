import { locationAccess } from "@/electron-main/lib/mac-native";
import { publisher } from "@/electron-main/rpc/publisher";
import { getSiteCaptureStore } from "@/electron-main/stores/workspace/site-capture";
import { type GuestLocation, type SiteCaptureSetting } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import {
  BrowserWindow,
  type WebContents,
  webContents as allWebContents,
} from "electron";

import { guests, hostOfGuest, isTabGuest } from "./guest-registry";
import { log } from "./log";
import { mediaDecision } from "./media-capture-policy";
import { originOf } from "./page-capture";

/**
 * Where each tab's page stands with the computer's location, by its guest.
 * All of it is the page's: a frame in it asks only where the page's own
 * markup lets it (`allow="geolocation"`), and is answered as the page, as in
 * Chrome.
 */
interface PageLocation {
  /** The requests waiting on the person, together one ask. */
  answers: ((allowed: boolean) => void)[];
  /** The page's origin that was let have it, for as long as the tab stays on it. */
  granted: string;
  state: GuestLocation["state"] | null;
}

const pages = new Map<number, PageLocation>();

function changed() {
  publisher.publish("browser.location-changed", null);
}

function settle(page: PageLocation, allowed: boolean) {
  const answers = page.answers;
  page.answers = [];
  for (const answer of answers) {
    answer(allowed);
  }
}

/** The guest's state, made and watched for its end the first time its page asks. */
function pageOf(contents: WebContents): PageLocation {
  const known = pages.get(contents.id);
  if (known) {
    return known;
  }
  const page: PageLocation = { answers: [], granted: "", state: null };
  const { id } = contents;
  pages.set(id, page);
  contents.once("destroyed", () => {
    settle(page, false);
    pages.delete(id);
    changed();
  });
  contents.on("did-navigate", (_event, url) => {
    settle(page, false);
    page.state = null;
    if (page.granted !== originOf(url)) {
      page.granted = "";
    }
    changed();
  });
  return page;
}

function settingOf(origin: string): SiteCaptureSetting {
  return getSiteCaptureStore().get("sites")[origin]?.location ?? "ask";
}

function keepSetting(origin: string, setting: SiteCaptureSetting) {
  const store = getSiteCaptureStore();
  const sites = store.get("sites");
  store.set("sites", {
    ...sites,
    [origin]: {
      ...sites[origin],
      location: setting === "ask" ? undefined : setting,
    },
  });
}

/** Whether the page has the location, this visit or always, as it reads from `navigator.permissions`. */
export function hasLocation(contents: WebContents): boolean {
  const origin = originOf(contents.getURL());
  return (
    !!origin &&
    (pages.get(contents.id)?.granted === origin ||
      settingOf(origin) === "allow")
  );
}

/**
 * Lets the page have the location once the system lets the app. Where nobody
 * has answered the system, it asks for a page a person is looking at
 * (`inFront`), and any other is refused for now.
 */
async function grant(
  contents: WebContents,
  origin: string,
  inFront: boolean,
  answer: (allowed: boolean) => void,
) {
  const system =
    process.platform === "darwin"
      ? await locationAccess({ request: inFront }).catch(
          () => "denied" as const,
        )
      : "allowed";
  log.info(`location system=${system} guest=${contents.id}`);
  // The person can have gone to another page while the system asked.
  if (contents.isDestroyed() || originOf(contents.getURL()) !== origin) {
    answer(false);
    return;
  }
  const page = pageOf(contents);
  const allowed = system === "allowed";
  page.state = allowed
    ? "allowed"
    : system === "not-asked"
      ? "refused"
      : "system";
  if (allowed) {
    page.granted = origin;
  }
  changed();
  answer(allowed);
}

/**
 * A page's request for the computer's location (`geolocation`). A tab's page
 * whose site always may, or that was let have it this visit, has it whether
 * or not a person is looking at it, as in Chrome; the rest is decided as a
 * request for the microphone or camera is (`mediaDecision`), so only a page
 * in front asks. Refused unasked on Linux, where Chromium has only Google's
 * network service to find it, which needs a key the app does not have.
 */
export function handleLocationRequest(
  contents: WebContents,
  answer: (allowed: boolean) => void,
) {
  const origin = originOf(contents.getURL());
  const record = guests.get(contents.id);
  const host = hostOfGuest(contents);
  const setting = settingOf(origin);
  const shown = record?.entry?.shown ?? false;
  const windowFocused =
    !!host && !!BrowserWindow.fromWebContents(host)?.isFocused();
  const decision =
    !origin || process.platform === "linux"
      ? "refuse"
      : setting !== "block" && isTabGuest(record) && hasLocation(contents)
        ? "allow"
        : mediaDecision({
            grantedBefore: false,
            record,
            settings: [setting],
            shown,
            windowFocused,
          });
  log.info(
    `location ${decision} guest=${contents.id} origin=${origin || "none"} inputAgoMs=${record?.userInputAt ? Date.now() - record.userInputAt : "never"}`,
  );
  if (decision === "allow") {
    void grant(contents, origin, shown && windowFocused, answer);
    return;
  }
  // A page that gave up waiting and asks again while its ask is up joins it,
  // whatever the time since the person clicked.
  if (
    decision === "ask" ||
    (decision === "refuse" && pages.get(contents.id)?.state === "asking")
  ) {
    const page = pageOf(contents);
    page.answers.push(answer);
    page.state = "asking";
    changed();
    return;
  }
  // A tab's page, which the person can allow or unblock from its omnibar; a
  // popup left a window of its own has none.
  if (isTabGuest(record) && origin && process.platform !== "linux") {
    pageOf(contents).state = decision === "blocked" ? "blocked" : "refused";
    changed();
  }
  answer(false);
}

/** Every tab's page that asked for the location since it loaded. */
export function listLocations(): GuestLocation[] {
  return [...pages].flatMap(([id, { state }]) => {
    const targetId = guests.get(id)?.entry?.targetId;
    const url = allWebContents.fromId(id)?.getURL() ?? "";
    if (!targetId || !state) {
      return [];
    }
    const origin = originOf(url);
    return [
      {
        origin,
        setting: settingOf(origin),
        site: URL.parse(url)?.host ?? "",
        state,
        targetId,
      },
    ];
  });
}

function asked(targetId: BrowserTargetId) {
  for (const [id, page] of pages) {
    const contents = allWebContents.fromId(id);
    if (
      guests.get(id)?.entry?.targetId === targetId &&
      contents &&
      !contents.isDestroyed()
    ) {
      return { contents, origin: originOf(contents.getURL()), page };
    }
  }
  return undefined;
}

/** The person's answer to the ask: always or never for the site, which is kept, this visit only, or the ask put away (no for now). */
export function answerLocationAsk(
  targetId: BrowserTargetId,
  answer: "always" | "dismiss" | "never" | "once",
) {
  const found = asked(targetId);
  if (found?.page.state !== "asking") {
    return;
  }
  const { contents, origin, page } = found;
  log.info(`location answer=${answer} guest=${contents.id}`);
  if (answer === "always" || answer === "never") {
    keepSetting(origin, answer === "always" ? "allow" : "block");
  }
  page.state = answer === "never" ? "blocked" : null;
  if (answer === "dismiss" || answer === "never") {
    settle(page, false);
    changed();
    return;
  }
  const answers = page.answers;
  page.answers = [];
  changed();
  void grant(contents, origin, true, (allowed) => {
    for (const each of answers) {
      each(allowed);
    }
  });
}

/** What the person set for the page's site from its mark, kept for the next ask. */
export function setSiteLocation(
  targetId: BrowserTargetId,
  setting: SiteCaptureSetting,
) {
  const found = asked(targetId);
  if (!found?.origin) {
    return;
  }
  keepSetting(found.origin, setting);
  if (setting === "block") {
    found.page.granted = "";
    found.page.state = "blocked";
  }
  changed();
}

/** The person allowed what the page asked for without a click: its origin has it for this visit, and the page loads again to ask once more. */
export function allowLocation(targetId: BrowserTargetId) {
  const found = asked(targetId);
  if (found?.page.state !== "refused") {
    return;
  }
  found.page.granted = found.origin;
  log.info(`location allowed from the omnibar guest=${found.contents.id}`);
  found.contents.reload();
}

/** Reload on a page its site's setting or the system refused, once the person changed it. */
export function reloadLocationPage(targetId: BrowserTargetId) {
  asked(targetId)?.contents.reload();
}

/** Takes back every page's grant, as clearing a browser's site data does with the sites' own answers. */
export function forgetLocationGrants() {
  for (const page of pages.values()) {
    page.granted = "";
  }
  changed();
}
