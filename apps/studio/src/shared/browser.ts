// Contract shared by the main process (browser-view manager) and the renderer
// (browser webview pool). The browser guest is a renderer `<webview>`; the main
// process drives it over CDP after grabbing the guest WebContents in
// `did-attach-webview`. The partition carries each guest's target id to the
// main process, which selects its workspace browser session in
// `will-attach-webview`.

import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "@instrument-org/workspace/client";

/**
 * The renderer sets the guest's `partition` to this prefix + the encoded target
 * id. `will-attach-webview` only surfaces recognized webview attributes (not
 * arbitrary `data-*`), so the partition string is how the renderer tells the
 * main process which target a guest belongs to. Main overrides the guest
 * session with the workspace browser profile (which takes precedence over a
 * partition string), so this partition value is just a carrier.
 */
const BROWSER_PARTITION_PREFIX = "persist:browser-route:";

/**
 * Logical guest viewport. Kept fixed across visibility modes so the browser's
 * capture surface is stable; the visible tab scales it to fit.
 */
export const BROWSER_GUEST_VIEWPORT = { height: 800, width: 1280 };

/**
 * A recorded browser target and whether its guest has attached yet. Streamed
 * over `browser.live.targets`: the pool mounts a `<webview>` for every id
 * (attached or not -- mounting is what triggers the attach), while the UI treats
 * only attached targets as "live" (guest present, not a placeholder).
 */
export interface BrowserGuestTarget {
  // Whether the guest is asleep (BrowserEntry.asleep): the pool hides its
  // element so it draws nothing while no slot shows it.
  asleep: boolean;
  attached: boolean;
  // Per-entry generation (see BrowserEntry.generation). The id is stable across
  // a destroy+recreate of the same (task, session), so the pool diffs the
  // generation to know it must dispose the old guest and mount a fresh one.
  generation: number;
  id: BrowserTargetId;
  // Whether a real page has started loading in this guest (see
  // BrowserEntry.navigated). What the UI shows a browser for: an attached guest
  // that has only ever held `about:blank` is one nothing asked to see.
  navigated: boolean;
  // Whether the target is a page's popup, drawn in a view main places over
  // the tab's slot (`placePopup`), so the pool mounts no `<webview>` for it.
  popup: boolean;
  // Set on a spare guest (BrowserEntry.spare): started ahead under the id the
  // window's next page tab takes, and no tab's until one does.
  spare?: true;
}

/**
 * How a tab's last page load ended: Chromium's net error for one that
 * failed, or the HTTP status of the response it committed.
 */
export type GuestLastLoad =
  | { errorCode: number; errorDescription: string; url: string }
  | { errorCode?: undefined; httpResponseCode: number; url: string };

/**
 * A page's own dialog waiting on an answer, which the tab shows over its
 * page: a message (`alert`), a question with OK and Cancel (`confirm`), a
 * question with a text field (`prompt`), or the page asking whether to leave
 * with changes it has not saved (`leave`, its `beforeunload`).
 */
export interface PageDialog {
  /**
   * The close or quit a `leave` question holds up, whose own chord pressed
   * again answers Leave Page. Absent for a navigation.
   */
  closing?: "close" | "quit";
  /** What a `prompt` offers as the answer before anything is typed. */
  defaultValue?: string;
  id: string;
  /**
   * `leave` and `reload` are a page's `beforeunload` asking before it goes,
   * for a navigation or close and for a reload. `resubmit` is the browser
   * asking before a reload sends a form again (`form-resubmit.ts`).
   */
  kind: "alert" | "confirm" | "leave" | "prompt" | "reload" | "resubmit";
  message: string;
  /** The host of the page asking, with its port when not the default. */
  site: string;
  targetId: BrowserTargetId;
}

/** An answer to a page's dialog: OK (or Leave Page), with what was typed into a `prompt`, or Cancel. */
export type PageDialogAnswer =
  | { accept: false }
  | { accept: true; text?: string };

/**
 * A page asking for a username and password (HTTP basic or digest auth, or a
 * proxy in its way), waiting on the person's answer in the tab's window.
 */
export interface GuestSignIn {
  id: string;
  /** A proxy between the guest and the site asked, rather than the site. */
  proxy: boolean;
  realm: string;
  /** The host the sign-in is for, with its port when not the default. */
  site: string;
  targetId: BrowserTargetId;
  /**
   * Whether the address asking is potentially trustworthy in Chromium's
   * terms (https, or localhost), where its dialog says nothing of privacy.
   */
  trustworthy: boolean;
}

/**
 * A site asking which certificate to identify the person with (TLS client
 * authentication), waiting on their pick in the tab's window.
 */
export interface GuestCertificateRequest {
  /** The certificates on this computer the site accepts, as the picker lists them. */
  certificates: {
    fingerprint: string;
    issuer: string;
    subject: string;
    /** When it expires, in seconds since the epoch. */
    validExpiry: number;
  }[];
  id: string;
  /** The host asking, with its port when not https's own. */
  site: string;
  targetId: BrowserTargetId;
}

/**
 * A page asking to share a screen or window, waiting on the person's pick in
 * the tab's window. Asked only where the system has no picker of its own.
 */
export interface GuestScreenShare {
  id: string;
  /** The host of the page asking. */
  site: string;
  sources: {
    id: string;
    kind: "screen" | "window";
    name: string;
    /** A picture of it, as a data URL; empty when there is none. */
    thumbnail: string;
  }[];
  targetId: BrowserTargetId;
}

/**
 * Whether a failed load's error code is a certificate error: Chromium's
 * `ERR_CERT_*` range, -200 down to -218 (`ERR_CERT_END` is -219).
 */
export function isCertificateError(errorCode: number): boolean {
  return errorCode <= -200 && errorCode > -219;
}

/**
 * Zoom range for the browser guest, matching desktop Chrome's 25%–500%. The
 * shared `steppedZoom` ladder (see `@/shared/zoom`) is restricted to this range
 * so the panel's zoom widget (renderer) and the keyboard shortcuts (main
 * process) step and clamp identically.
 */
export const BROWSER_ZOOM_MAX = 5;
export const BROWSER_ZOOM_MIN = 0.25;

export function browserPartition(targetId: BrowserTargetId): string {
  // Encode so the target id's `/` doesn't complicate the partition string.
  return `${BROWSER_PARTITION_PREFIX}${encodeURIComponent(targetId)}`;
}

export function targetIdFromPartition(
  partition: string | undefined,
): BrowserTargetId | null {
  if (!partition?.startsWith(BROWSER_PARTITION_PREFIX)) {
    return null;
  }
  let raw: string;
  try {
    raw = decodeURIComponent(partition.slice(BROWSER_PARTITION_PREFIX.length));
  } catch {
    // Malformed percent-encoding: not a partition we produced. Return null so
    // the main-process attach handler leaves the webview alone instead of
    // throwing out of `will-attach-webview`.
    return null;
  }
  const result = BrowserTargetIdSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/** The microphone and the camera, as a page asks for them. */
export interface CaptureDevices {
  audio: boolean;
  video: boolean;
}

/** What a person told the browser about one device, or location, on one site: always, never, or ask each time. */
export type SiteCaptureSetting = "allow" | "ask" | "block";

/** Where a tab's page stands with the computer's location, once it has asked for it. */
export interface GuestLocation {
  /** The page's origin, which its setting is kept by. */
  origin: string;
  setting: SiteCaptureSetting;
  /** The page's host, as its mark names it. */
  site: string;
  /**
   * `asking` waits on the person's answer and `allowed` has it; refused
   * because its site was told never (`blocked`), because no person had just
   * used the tab (`refused`), or because the Mac lets the app have no
   * location (`system`).
   */
  state: "allowed" | "asking" | "blocked" | "refused" | "system";
  targetId: BrowserTargetId;
}

/** What ad blocking did on a tab's page. */
interface AdBlockingPage {
  /** An agent turned blocking off in the tab. */
  agentOff: boolean;
  /** The hosts refused since the page began, in the order they were. */
  blocked: string[];
  /** The page's site, which blocking is turned off for. */
  site: string;
  targetId: BrowserTargetId;
}

/** What the shield and the Extensions page say about ad blocking. */
export interface AdBlockingReport {
  /** When the block lists were last fetched; null before they have loaded. */
  listsUpdatedAt: null | number;
  pages: AdBlockingPage[];
}

/**
 * What a tab's page plays that its tab and its group's row show: its sound,
 * from when it starts until two seconds after it stops, and a video of its
 * in its own floating window.
 */
export interface PageMedia {
  pictureInPicture: boolean;
  /** `muted` while it makes sound nobody hears: a page is muted until a person uses it. */
  sound: "muted" | "playing" | null;
  targetId: BrowserTargetId;
}

/**
 * What plays in a tab's page out of sight, or was paused there: the one page
 * the sidebar's card shows and controls.
 */
export interface NowPlaying {
  artist: string;
  /** The web address of the song's picture, where the page names one. */
  artwork?: string | undefined;
  canGoBack: boolean;
  canGoOn: boolean;
  isPlaying: boolean;
  targetId: BrowserTargetId;
  /** The song's, else the page's. */
  title: string;
  /** The page's address. */
  url: string;
}

/**
 * Where a tab's page stands with the microphone and camera: what it is
 * using now, the ask waiting on the person, what it was refused and why, and
 * what its site was told.
 */
export interface GuestCapture {
  /** What the page asked for that waits on the person's answer. */
  ask: CaptureDevices | null;
  /** Refused because the site was told never. */
  blocked: CaptureDevices | null;
  /** The device the person picked for the site, by name. */
  devices: { audio?: string | undefined; video?: string | undefined };
  /** The page's origin, which its settings are kept by. */
  origin: string;
  /** Whether Pause reaches every track: not when a frame below the main one may be using a device. */
  pausable: boolean;
  /** Its tracks are on but sending silence and a black picture. */
  paused: boolean;
  /** Asked for and refused because no person had just clicked in the tab. */
  refused: CaptureDevices | null;
  settings: { audio: SiteCaptureSetting; video: SiteCaptureSetting };
  /** What the page shares, as the surface the person picked reports it. */
  sharing: "screen" | "window" | null;
  /** The page's host, as the popover names it. */
  site: string;
  /** Turned off for the app in the system's privacy settings. */
  system: "camera" | "microphone" | null;
  targetId: BrowserTargetId;
  using: CaptureDevices;
}

/** What the window shows of a popup's page, sent with each thing it does. */
export interface PopupState {
  canGoBack: boolean;
  canGoForward: boolean;
  /** The icons the page up has named; none until it names one. */
  favicons: string[];
  loading: boolean;
  title: string;
  url: string;
  webContentsId: number;
  zoom: number;
}

/** What a popup's page did, in the shape a `<webview>`'s own event carries. */
export type PopupEvent =
  | {
      detail: {
        errorCode: number;
        errorDescription: string;
        isMainFrame: boolean;
        validatedURL: string;
      };
      name: "did-fail-load";
    }
  | { detail: { favicons: string[] }; name: "page-favicon-updated" }
  | {
      /** Whether the window asked for it (`popup.moveKeyboard`). */
      detail: { asked: boolean };
      name: "focus";
    }
  | { detail: object; name: "blur" }
  | { detail: { httpResponseCode: number; url: string }; name: "did-navigate" }
  | {
      detail: { isInPlace: boolean; isMainFrame: boolean; url: string };
      name: "did-start-navigation";
    }
  | {
      detail: { isMainFrame: boolean; url: string };
      name: "did-navigate-in-page";
    }
  | {
      detail: {
        result: {
          activeMatchOrdinal: number;
          finalUpdate: boolean;
          matches: number;
        };
      };
      name: "found-in-page";
    }
  | { detail: { title: string }; name: "page-title-updated" }
  | {
      detail: object;
      name: "did-start-loading" | "did-stop-loading" | "dom-ready";
    };
