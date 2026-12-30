import { type BrowserTargetId } from "@instrument-org/workspace/schemas";

import {
  app,
  type InputEvent,
  type Session,
  type WebContents,
  webContents,
  webFrameMain,
} from "electron";

import type { BrowserEntry } from "./entry";
import type { SentForm } from "./form-resubmit";

/**
 * What a web contents in one of the app's browser sessions is: a tab's guest
 * (`webview`), a window a guest's page opened (`popup`), or a window that
 * draws a file for its picture and is never seen (`picture`).
 */
export type GuestRole = "picture" | "popup" | "webview";

/** A frame as the main process names one: its renderer process and its routing id there. */
export interface FrameId {
  processId: number;
  routingId: number;
}

export interface GuestRecord {
  /** The contents itself, for the hooks that act on it. */
  readonly contents: WebContents;
  /**
   * Whether the main frame has committed a document, which Chromium's
   * `NavigationController::IsInitialNavigation()` is the reverse of. A
   * contents whose first navigation became a download has none.
   */
  committed: boolean;
  /**
   * When the main frame last started loading another document, by
   * `Date.now()`, or 0 if never: whether the page it shows came after a
   * click elsewhere in the window.
   */
  documentStartedAt: number;
  /** The tab's entry a `webview` is bound to, from `did-attach-webview` on: its target, task and download authorization. */
  entry: BrowserEntry | null;
  /**
   * The document each frame last loaded, by `processId:routingId`, as of its
   * last cross-document navigation. A frame's own `url` is not that:
   * `history.pushState` and `history.replaceState` rewrite it to any address
   * of the same origin without loading anything, and every `file://` page
   * shares one origin, so a page could name itself `/etc/z.html` and be
   * judged as though it sat in `/etc`. This moves only when a frame commits a
   * new document (`did-frame-navigate`).
   */
  readonly frames: Map<
    string,
    FrameId & {
      /**
       * The address the frame's page gave itself without loading another
       * document. For saying where the page is, never for judging it.
       */
      shown?: string;
      url: string;
    }
  >;
  /**
   * Whether a person entered something into the page since its document
   * loaded (`page-edits.ts`), which unloading the page would lose.
   */
  edited: boolean;
  /** When a person last entered something into it, while `edited`. */
  editedAt: number;
  /**
   * The main frame's latest request, from the session's `onBeforeRequest`
   * (`form-resubmit.ts`): its method, which a failed load's event leaves out,
   * and what a form sent.
   */
  mainFrameRequest?: { form: SentForm | undefined; method: string };
  /** The form that made the page the main frame shows, as of its last commit or failed load. */
  pageForm?: SentForm;
  /**
   * A form being sent again, until its request goes: the origin of the page
   * the form was on, which a load main starts would otherwise send as `null`,
   * and a site's forgery check refuses.
   */
  formResending?: { origin: string; url: string };
  /** Whether the contents' page is in HTML full screen, from Electron's `enter-` and `leave-html-full-screen`. */
  htmlFullScreen: boolean;
  /**
   * Whether a video of the page's main document plays in its own floating
   * window, as the guest's preload says (`page-picture-in-picture.ts`),
   * until it loads another document.
   */
  pictureInPicture: boolean;
  /**
   * When the contents last started or stopped making sound a person could
   * hear, by `Date.now()`, or 0 if never: once it stops, how long it has
   * been quiet. A muted page's sound is left out: nobody hears it, and a page
   * is muted until a person uses it (`tab-sound.ts`).
   */
  soundChangedAt: number;
  readonly id: number;
  /**
   * Where in the page a person last pressed the mouse, in the page's own
   * pixels, and when: where a download that press starts is drawn leaving
   * from.
   */
  pressedAt?: { at: number; x: number; y: number };
  readonly role: GuestRole;
  /**
   * When a person last clicked, tapped or pressed a key in this contents, by
   * `Date.now()`, or 0 if never. Input an agent's CDP command dispatches is
   * not counted; see `noteUserInput` in `external-app-links.ts`.
   */
  userInputAt: number;
  /**
   * The address of the latest main-frame response when it is a human check
   * (`human-check.ts`), until a document commits: a response can also become
   * a download, or nothing.
   */
  challengeResponse?: string;
  /** The document the main frame shows, as of its last commit. */
  mainDocument?: {
    /** By `Date.now()`. */
    committedAt: number;
    /** Tells this document from any other a guest has shown, one at the same address included. */
    id: number;
    /** Its own response said it is a human check. */
    isChallenge: boolean;
    status: number;
    url: string;
  };
  /** A person has clicked, tapped, typed or scrolled in it (`isPersonUse`). */
  usedByPerson: boolean;
  /** The kind of input `userInputAt` is from, for the log line that says what counted as the person. */
  userInputType?: InputEvent["type"];
  /** A person has scrolled it, which leaves a place a reload can lose. It lets a page do nothing, unlike a click or a key. */
  wasScrolled: boolean;
}

/**
 * How long a page stays busy after it stops making sound, as Chromium keeps
 * a tab from discard a minute after its sound stops
 * (`kTabAudioProtectionTime`): a paused podcast or a video between parts.
 */
export const RECENT_SOUND_MS = 60_000;

/**
 * Whether a page keeps its guest for its media: it made sound within
 * `RECENT_SOUND_MS`, or a video of its plays in a floating window. What plays
 * now is read from the contents itself (`isCurrentlyAudible`).
 */
export function isHeldForMedia(
  record: Pick<GuestRecord, "pictureInPicture" | "soundChangedAt"> | undefined,
  now = Date.now(),
) {
  return (
    record !== undefined &&
    (record.pictureInPicture ||
      (record.soundChangedAt > 0 &&
        now - record.soundChangedAt < RECENT_SOUND_MS))
  );
}

/**
 * Whether a record is a tab's guest: a `webview`, or a page's popup shown as
 * a tab (`adoptPopup` in manager.ts), which is bound to its tab's entry. A
 * popup left a window of its own is no tab's.
 */
export function isTabGuest(
  record: (Pick<GuestRecord, "role"> & { entry?: null | object }) | undefined,
): boolean {
  return (
    record?.role === "webview" ||
    (record?.role === "popup" && record.entry != null)
  );
}

/**
 * Whether a contents is one of the app's own windows. A page's popup is a
 * `window` to Electron as well, and is a site's.
 */
export function isAppWindow(contents: WebContents): boolean {
  return (
    contents.getType() === "window" && guests.get(contents.id) === undefined
  );
}

/**
 * The page of the app window a tab's guest is in: a `webview`'s embedder,
 * and for a popup shown as a tab, which has none, its tab's window. Null
 * for any other contents, and once that window has gone.
 */
export function hostOfGuest(contents: WebContents): null | WebContents {
  const hostId = guests.get(contents.id)?.entry?.hostId;
  // Typed as always there, and null for a contents that is no `webview`.
  const embedder = contents.hostWebContents as null | WebContents;
  const host =
    embedder ?? (hostId == null ? null : (webContents.fromId(hostId) ?? null));
  return host && !host.isDestroyed() ? host : null;
}

const keyOf = ({ processId, routingId }: FrameId) =>
  `${processId}:${routingId}`;

/**
 * The key of a frame a caller passes in, or undefined once it is gone: a
 * `WebFrameMain` whose render frame was disposed (a page mid-unload) throws
 * on reading `processId`.
 */
const keyOfLive = (frame: FrameId) => {
  try {
    return keyOf(frame);
  } catch {
    return undefined;
  }
};

/**
 * Every web contents in the app's browser sessions, by its webContents id.
 *
 * All of a workspace's guests share one session, so a request, a download or
 * an IPC message names only the contents it came from. Every hook on the
 * session reads that contents' record here: which tab and task it belongs to,
 * whether it is a guest or a popup, what each frame loaded, the page it is
 * editing, and whether its task turned ad blocking off. A record comes into
 * being with its contents and goes with it.
 */
export function createGuestRegistry() {
  const records = new Map<number, GuestRecord>();
  const roleOfSession = new Map<
    Session,
    {
      onTracked?: (record: GuestRecord) => void;
      roleOf: (contents: WebContents) => GuestRole;
    }
  >();
  const unblockedTargets = new Set<BrowserTargetId>();
  let listening = false;
  let documents = 0;

  function track(contents: WebContents, role: GuestRole): GuestRecord {
    const { id } = contents;
    const record: GuestRecord = {
      committed: false,
      contents,
      documentStartedAt: 0,
      edited: false,
      editedAt: 0,
      entry: null,
      frames: new Map(),
      htmlFullScreen: false,
      id,
      pictureInPicture: false,
      role,
      soundChangedAt: 0,
      usedByPerson: false,
      userInputAt: 0,
      wasScrolled: false,
    };
    records.set(id, record);
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) {
        record.documentStartedAt = Date.now();
      }
    });
    contents.on("enter-html-full-screen", () => {
      record.htmlFullScreen = true;
    });
    contents.on("leave-html-full-screen", () => {
      record.htmlFullScreen = false;
    });
    contents.on("audio-state-changed", () => {
      if (!contents.isAudioMuted()) {
        record.soundChangedAt = Date.now();
      }
    });
    contents.on(
      "did-frame-navigate",
      (_event, url, status, _text, isMainFrame, processId, routingId) => {
        if (isMainFrame) {
          record.mainDocument = {
            committedAt: Date.now(),
            id: ++documents,
            // A response carries no fragment; the committed address can.
            isChallenge: record.challengeResponse === url.split("#")[0],
            status,
            url,
          };
          record.challengeResponse = undefined;
          record.committed = true;
          record.edited = false;
          record.pictureInPicture = false;
        }
        forgetGoneFrames(record.frames);
        record.frames.set(keyOf({ processId, routingId }), {
          processId,
          routingId,
          url,
        });
      },
    );
    contents.on(
      "did-navigate-in-page",
      (_event, url, _isMainFrame, processId, routingId) => {
        const frame = record.frames.get(keyOf({ processId, routingId }));
        if (frame) {
          frame.shown = url;
        }
      },
    );
    // A load that fails puts an error page in the document's place, which
    // `did-frame-navigate` does not report. A load called off (-3) leaves
    // the document where it was.
    contents.on(
      "did-fail-load",
      (_event, errorCode, _description, _url, isMainFrame) => {
        if (isMainFrame && errorCode !== -3) {
          record.edited = false;
          record.pictureInPicture = false;
        }
      },
    );
    contents.once("destroyed", () => {
      if (records.get(id) === record) {
        records.delete(id);
      }
    });
    return record;
  }

  return {
    /**
     * The address `frame` of contents `id` is at, as a person sees it: a web
     * page's own moves within its document included. Any other document is
     * at the address it loaded, since a file's page can name itself any
     * other file.
     */
    addressOf(
      id: number | undefined,
      frame: FrameId | null | undefined,
    ): string | undefined {
      if (id === undefined || !frame) {
        return;
      }
      const key = keyOfLive(frame);
      const found = key ? records.get(id)?.frames.get(key) : undefined;
      return found && /^https?:/i.test(found.url)
        ? (found.shown ?? found.url)
        : found?.url;
    },
    /** The guest bound to a tab's entry, from `did-attach-webview` on. */
    bind(id: number, entry: BrowserEntry) {
      const record = records.get(id);
      if (record) {
        record.entry = entry;
      }
    },
    /** The document `frame` of contents `id` last loaded, when one was recorded. */
    documentOf(
      id: number | undefined,
      frame: FrameId | null | undefined,
    ): string | undefined {
      if (id === undefined || !frame) {
        return;
      }
      const key = keyOfLive(frame);
      return key ? records.get(id)?.frames.get(key)?.url : undefined;
    },
    /** The tab's entry for a guest, when the contents is one bound to a tab. */
    entryOf(id: number): BrowserEntry | undefined {
      return records.get(id)?.entry ?? undefined;
    },
    get(id: number): GuestRecord | undefined {
      return records.get(id);
    },
    /** Whether an agent driving the contents' tab turned ad blocking off for it. */
    isAdBlockExempt(id: number): boolean {
      const targetId = records.get(id)?.entry?.targetId;
      return targetId !== undefined && unblockedTargets.has(targetId);
    },
    records(): IterableIterator<GuestRecord> {
      return records.values();
    },
    /**
     * Turns ad blocking off (`false`) or on (`true`) for the tabs an agent
     * drives, or with `undefined` only asks; answers whether it blocks in
     * every one of them.
     */
    setAdBlocking(
      targets: readonly BrowserTargetId[],
      blocking: boolean | undefined,
    ): boolean {
      for (const targetId of targets) {
        if (blocking === false) {
          unblockedTargets.add(targetId);
        } else if (blocking === true) {
          unblockedTargets.delete(targetId);
        }
      }
      return targets.every((targetId) => !unblockedTargets.has(targetId));
    },
    /** Records one contents directly; the app's sessions go through {@link watchSession}. */
    track,
    /**
     * Records every web contents created in `session` from now on, in the
     * role `roleOf` gives it, and hands each record to `onTracked`. Call it
     * before the session's first contents exists: one made earlier has no
     * record, and its frames read nothing.
     */
    watchSession(
      session: Session,
      roleOf: (contents: WebContents) => GuestRole,
      onTracked?: (record: GuestRecord) => void,
    ) {
      roleOfSession.set(session, { onTracked, roleOf });
      if (listening) {
        return;
      }
      listening = true;
      app.on("web-contents-created", (_event, contents) => {
        const watched = roleOfSession.get(contents.session);
        if (watched) {
          watched.onTracked?.(track(contents, watched.roleOf(contents)));
        }
      });
    },
  };
}

export type GuestRegistry = ReturnType<typeof createGuestRegistry>;

/** The app's one registry, which every browser session hook reads. */
export const guests = createGuestRegistry();

/**
 * Drops the frames that no longer exist, so a long-lived guest's record holds
 * only what it has. A frame kept for Back (the back/forward cache) still
 * exists, and keeps its entry.
 */
function forgetGoneFrames(frames: Map<string, FrameId>) {
  for (const [key, { processId, routingId }] of frames) {
    if (!webFrameMain.fromId(processId, routingId)) {
      frames.delete(key);
    }
  }
}
