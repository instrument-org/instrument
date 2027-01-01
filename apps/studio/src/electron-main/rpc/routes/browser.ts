import { getAppWindows } from "@/electron-main/windows/app-window";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import { liveRead } from "@instrument-org/workspace/rpc";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "@instrument-org/workspace/schemas";
import { TargetClosedError } from "@/electron-main/browser-view/entry";
import {
  getDesiredGuestSurfaces,
  recordEffectiveGuestSurface,
  setRasterBudget,
} from "@/electron-main/browser-view/guest-surface";
import {
  cancelDownload,
  clearDownloads,
  readDownloads,
  pauseDownload,
  removeDownload,
  resumeDownload,
  retryDownload,
} from "@/electron-main/browser-view/download-list";
import { retryDownloadFrom } from "@/electron-main/browser-view/downloads";
import { isQuitUnderWay } from "@/electron-main/lib/quit";
import { menuAnswerFor } from "@/electron-main/menus/menu-chord";
import { configureGuestSession } from "@/electron-main/browser-view/guest-session";
import {
  certificateExceptions,
  getBrowserViewManager,
  guestCertificateRequests,
  guestSignIns,
} from "@/electron-main/browser-view/manager";
import { screenShares } from "@/electron-main/browser-view/screen-share";
import {
  allowCapture,
  answerAsk,
  listCaptures,
  pauseCapture,
  reloadCapturePage,
  setSiteCapture,
  stopCapture,
  stopScreenShare,
  systemRefusal,
} from "@/electron-main/browser-view/page-capture";
import {
  allowLocation,
  answerLocationAsk,
  listLocations,
  reloadLocationPage,
  setSiteLocation,
} from "@/electron-main/browser-view/page-location";
import { holdPageDrawn } from "@/electron-main/browser-view/page-clocks";
import { pageHangs } from "@/electron-main/browser-view/page-hangs";
import { reachLocalAddress } from "@/electron-main/browser-view/local-network-access";
import { hearOnReturn } from "@/electron-main/browser-view/tab-sound";
import { isGuestOnTheWay } from "@/electron-main/stores/workspace/tab-guests";
import {
  closeNowPlaying as closeCard,
  controlPlayer,
  readNowPlaying,
} from "@/electron-main/browser-view/now-playing";
import { listPageMedia } from "@/electron-main/browser-view/page-media";
import {
  keepBusyPageRunning,
  listBusyPages,
} from "@/electron-main/browser-view/busy-pages";
import {
  printPageById,
  savePageAs,
  sharePage,
  viewPageSource,
} from "@/electron-main/browser-view/page-actions";
import { pageCertificates } from "@/electron-main/browser-view/page-certificates";
import { pageDialogs } from "@/electron-main/browser-view/page-dialogs";
import {
  adBlockingChanged,
  adBlockingReport,
} from "@/electron-main/browser-view/content-blocking";
import { guests } from "@/electron-main/browser-view/guest-registry";
import { suggestSearches } from "@/electron-main/browser-view/search-engine";
import { SearchSuggestionsSchema } from "@/shared/search-engines";
import { siteIconDeps } from "@/electron-main/lib/app-protocol";
import { rememberRecordedPageIcon } from "@/electron-main/lib/page-icons";
import { rememberPageIcon as keepPageIcon } from "@/electron-main/lib/site-icons";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import { openTabGuest } from "@/electron-main/stores/workspace/tab-guests";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  type AdBlockingReport,
  type BrowserGuestTarget,
} from "@/shared/browser";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import { log } from "@/electron-main/browser-view/log";
import {
  app,
  Menu,
  nativeTheme,
  webContents as electronWebContents,
} from "electron";
import { pathAfterMoves } from "@/shared/window/host-path";
import { z } from "zod";

// Every recorded target and whether its guest has attached yet. The renderer
// pool mounts a `<webview>` for every id (mounting is what triggers the attach);
// the UI derives "live" from `attached`. Single source of truth for both, so
// there's no separate polled endpoint.
function currentTargets(webContentsId: number): BrowserGuestTarget[] {
  return getBrowserViewManager().getTargets(webContentsId);
}

/**
 * Opens the guest of a tab the window draws with none, or sends one to an
 * address (`openTabGuest`), mounted in the window that asked. The guest may
 * not exist yet when the click happens, so the address comes with the open
 * and the window never waits for its `<webview>` itself.
 */
const open = base
  .errors({
    BROWSER_OPEN_FAILED: {
      message: "Couldn’t open the browser",
    },
  })
  .input(
    z.object({
      /** Where a tab that comes up blank goes: the address the window remembers it at. */
      restoreUrl: z.string().min(1).optional(),
      /**
       * Whether this window takes the page from another that has its guest,
       * which reloads it here: `parked` unless the other window is showing
       * it, `always` when the person asked for it here.
       */
      take: z.enum(["always", "parked"]).optional(),
      targetId: BrowserTargetIdSchema,
      url: z.string().min(1).optional(),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    const { take, ...opening } = input;
    await openTabGuest({
      ...opening,
      host: {
        ...(take === undefined ? {} : { take }),
        webContentsId: context.webContentsId,
      },
    }).catch((error: unknown) => {
      // A quit closes every page while the window is up to ask for it again,
      // and a tab closed as its page comes up is gone as asked.
      if (isQuitUnderWay() || error instanceof TargetClosedError) {
        return;
      }
      throw errors.BROWSER_OPEN_FAILED({
        message: error instanceof Error ? error.message : "Unknown error",
      });
    });
  });

/** Whether what is asked of a guest is for this window, which mounts it. */
function isForHost(webContentsId: number, targetId: BrowserTargetId) {
  return getBrowserViewManager().isHostOf(webContentsId, targetId);
}

const events = {
  showPage: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.show-page", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  closePage: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.close-page", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  pagePressed: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.page-pressed", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  pageTyped: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.page-typed", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  linkPointer: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.link-pointer", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  navigationRefused: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe(
      "browser.navigation-refused",
      { signal },
    )) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  bookmarkLink: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.bookmark-link", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  commentOnPage: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.comment-on-page", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  openInNewTab: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.open-in-new-tab", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  popupChanged: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.popup-changed", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  popupClosed: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.popup-closed", {
      signal,
    })) {
      if (event.hostId === context.webContentsId) {
        yield event;
      }
    }
  }),
  pageBecameDownload: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe(
      "browser.page-became-download",
      { signal },
    )) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  restoreHostFocus: base.handler(async function* ({ context, signal }) {
    for await (const { taken, targetId } of publisher.subscribe(
      "browser.restore-host-focus",
      { signal },
    )) {
      if (isForHost(context.webContentsId, targetId)) {
        yield { taken };
      }
    }
  }),
  // Sizes for parked guests. Replays what is already recorded before streaming
  // changes, so a renderer reload restores every size the model asked for
  // rather than silently reverting its guests to the panel's last bounds.
  setGuestSurface: base.handler(async function* ({ context, signal }) {
    for (const [targetId, size] of getDesiredGuestSurfaces()) {
      if (isForHost(context.webContentsId, targetId)) {
        yield { size, targetId };
      }
    }

    for await (const event of publisher.subscribe("browser.set-guest-surface", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  zoomOutForAgent: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe(
      "browser.zoom-out-for-agent",
      { signal },
    )) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  stepPage: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.step-page", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  zoomPage: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.zoom-page", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
  pageZoomed: base.handler(async function* ({ context, signal }) {
    for await (const event of publisher.subscribe("browser.page-zoomed", {
      signal,
    })) {
      if (isForHost(context.webContentsId, event.targetId)) {
        yield event;
      }
    }
  }),
};

/** What ad blocking did on each tab's page, by its tab rather than its web contents. */
function readAdBlocking(): AdBlockingReport {
  const { listsUpdatedAt, pages } = adBlockingReport();
  return {
    listsUpdatedAt,
    pages: pages.flatMap(({ blocked, site, webContentsId }) => {
      const targetId = guests.get(webContentsId)?.entry?.targetId;
      return targetId
        ? [
            {
              agentOff: guests.isAdBlockExempt(webContentsId),
              blocked,
              site,
              targetId,
            },
          ]
        : [];
    }),
  };
}

const live = {
  /**
   * A hold, not a query: a window subscribes for as long as it draws a
   * tab's page, and ends the subscription as the page leaves the screen,
   * which starts its clocks (`page-clocks.ts`). What it yields says nothing.
   */
  presence: base
    .input(z.object({ targetId: BrowserTargetIdSchema }))
    .handler(async function* ({ input, signal }) {
      const release = holdPageDrawn(input.targetId);
      try {
        yield { active: true as const };
        await new Promise<void>((resolve) => {
          if (!signal || signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      } finally {
        release();
      }
    }),
  // What ad blocking did on each tab's page, sent again as that changes.
  adBlocking: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.ad-blocking-changed", { signal })],
      read: readAdBlocking,
    });
  }),
  // What each tab's page is using of the microphone and camera, or was
  // refused, sent again whenever that changes.
  captures: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.capture-changed", { signal })],
      read: listCaptures,
    });
  }),
  // Where each tab's page stands with the computer's location, sent again
  // whenever that changes.
  locations: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.location-changed", { signal })],
      read: listLocations,
    });
  }),
  // What each tab's page plays (sound, a floating video), sent again
  // whenever that changes.
  media: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.media-changed", { signal })],
      read: listPageMedia,
    });
  }),
  // What the sidebar's card shows: the page that plays out of sight.
  nowPlaying: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.now-playing-changed", { signal })],
      read: readNowPlaying,
    });
  }),
  // The tabs' pages that keep using a lot of CPU, sent again whenever that
  // changes.
  busyPages: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.busy-pages-changed", { signal })],
      read: listBusyPages,
    });
  }),
  // The sites with a certificate a person trusted anyway this run.
  certificateExceptions: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("browser.certificate-exceptions-changed", {
          signal,
        }),
      ],
      read: () => certificateExceptions.hosts(),
    });
  }),
  // The download list, newest first, sent again whenever it changes.
  downloads: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.downloads-changed", { signal })],
      read: readDownloads,
    });
  }),
  // The dialogs tabs' pages are waiting on, oldest first.
  pageDialogs: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("browser.page-dialogs-changed", { signal }),
      ],
      read: () => pageDialogs.list(),
    });
  }),
  // The tabs whose page stopped answering the person.
  pageHangs: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.page-hangs-changed", { signal })],
      read: () => pageHangs.list(),
    });
  }),
  // The sign-ins tabs' pages are waiting on, oldest first.
  signIns: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.sign-ins-changed", { signal })],
      read: () => guestSignIns.list(),
    });
  }),
  // The certificate picks tabs' pages are waiting on, oldest first.
  certificateRequests: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("browser.certificate-requests-changed", {
          signal,
        }),
      ],
      read: () => guestCertificateRequests.list(),
    });
  }),
  // The screen and window picks tabs' pages are waiting on, oldest first.
  screenShares: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("browser.screen-shares-changed", { signal }),
      ],
      read: () => screenShares.list(),
    });
  }),
  // Stream the browser targets. The renderer pool reconciles its guests to this
  // set (mount on add, dispose on remove) and the UI reads `attached`.
  // Re-subscribing always yields the current set, so nothing is stranded by a
  // change that happened before the listener existed.
  targets: base.handler(async function* ({ context, signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.targets-changed", { signal })],
      read: () => currentTargets(context.webContentsId),
    });
  }),
  // The pages other windows have guests for, and whether each shows its page.
  targetsElsewhere: base.handler(async function* ({ context, signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("browser.targets-changed", { signal })],
      read: () =>
        getBrowserViewManager().getTargetsElsewhere(context.webContentsId),
    });
  }),
};

// Real DOM focus/blur on a guest's `<webview>` element, reported by the
// renderer pool. Electron's WebContents#isFocused() is unreliable for
// `<webview>` guests, so keyboard commands (zoom, back/forward) trust this
// instead of asking the guest directly.
const syncFocus = base
  .input(
    z.object({
      byPerson: z.boolean().optional(),
      focused: z.boolean(),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    getBrowserViewManager().setGuestFocus(input.targetId, input.focused, {
      byPerson: input.byPerson,
    });
  });

// Whether a slot shows a guest or the pool parks it, reported by the pool on
// each change. Main grants a page full screen only in a shown guest.
const syncGuestShown = base
  .input(z.object({ shown: z.boolean(), targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    // A window a guest has left can still have word of it on the way, which is
    // no longer its to give.
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().setGuestShown(input.targetId, input.shown);
    }
  });

// Whether any of a window can be seen, as its page's visibility says: main
// lets the pages up in one that can't rest (`covered-pages.ts`).
const syncWindowInView = base
  .input(z.object({ inView: z.boolean() }))
  .handler(({ context, input }) => {
    getBrowserViewManager().setWindowInView(
      context.webContentsId,
      input.inView,
    );
  });

// Whether a window shows a tab's notice of a page that failed to load, the
// tab being up: main reloads the page by itself only while it does.
const syncFailureShown = base
  .input(z.object({ shown: z.boolean(), targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().setFailureShown(input.targetId, input.shown);
    }
  });

// A window's pool took its spare guest for a tab it is opening.
const spareTaken = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().spareTaken(input.targetId);
    }
  });

// A guest the agent's side zoomed on its own, back on its site's zoom.
const rejoinSiteZoom = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().rejoinSiteZoom(input.targetId);
    }
  });

// A guest zoomed for the agent's side, whose zoom stays its own rather than
// its site's.
const zoomGuestAlone = base
  .input(
    z.object({
      factor: z.number().positive(),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().zoomGuestAlone(input.targetId, input.factor);
    }
  });

// Whether a guest's page zooms itself, as Chromium's PDF viewer does, so its
// zoom is no page zoom for the address field to show.
const zoomsItself = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => getBrowserViewManager().zoomsItself(input.targetId));

// A guest zoomed by the person, whose zoom is its site's.
const zoomGuest = base
  .input(
    z.object({
      factor: z.number().positive(),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().zoomGuest(input.targetId, input.factor);
    }
  });

// A page whose place in its tab's history another guest takes up later keeps
// its history for that guest, named by the target it will come back as.
const keepHistory = base
  .input(
    z.object({
      as: BrowserTargetIdSchema,
      leaving: z.boolean(),
      targetId: BrowserTargetIdSchema,
      url: z.string().min(1),
    }),
  )
  .handler(async ({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      await getBrowserViewManager().keepHistoryFor(input);
    }
  });

// Closed tabs coming back, each page under an id of its own (`to`), which
// takes what the page it had kept.
const reopenPages = base
  .input(
    z.array(
      z.object({ from: BrowserTargetIdSchema, to: BrowserTargetIdSchema }),
    ),
  )
  .handler(({ input }) => {
    for (const { from, to } of input) {
      getBrowserViewManager().reopenPage(from, to);
    }
  });

// A guest's history forgotten but for the page it is on.
const clearHistory = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().clearHistoryOf(input.targetId);
    }
  });

// A page whose file its tab found at a new path, moved by another program.
const movePage = base
  .input(
    z.object({
      from: z.string().min(1),
      targetId: BrowserTargetIdSchema,
      to: z.string().min(1),
    }),
  )
  .handler(({ context, input: { from, targetId, to } }) => {
    if (isForHost(context.webContentsId, targetId)) {
      getBrowserViewManager().movePage(
        targetId,
        pathAfterMoves([{ from, to }]),
      );
    }
  });

const syncHostFocus = base.handler(() => {
  getBrowserViewManager().setHostFocus();
});

// Whether a guest that took the keyboard from its window gives it back: an
// agent's command put it there. The window holds off hearing it lost the
// keyboard while one does.
const returnsKeyboard = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(
    ({ context, input }) =>
      isForHost(context.webContentsId, input.targetId) &&
      getBrowserViewManager().returnsKeyboard(input.targetId),
  );

// The size the pool actually applied to a parked guest. Reported whenever it
// changes, so main can answer a window-dimension probe with what the guest has
// rather than what was last asked for -- the two diverge when the window shrinks
// under a granted size and the pool clamps to what it can rasterize.
const syncGuestSurface = base
  .input(
    z.object({
      height: z.number(),
      targetId: BrowserTargetIdSchema,
      width: z.number(),
    }),
  )
  .handler(({ input }) => {
    recordEffectiveGuestSurface({
      size: { height: input.height, width: input.width },
      targetId: input.targetId,
    });
  });

// How large a guest this window can rasterize in full, reported by the pool on
// startup and on every window resize. Main has no way to measure it and needs it
// to answer an agent asking for a viewport.
const syncRasterBudget = base
  .input(z.object({ height: z.number(), width: z.number() }))
  .handler(({ context, input }) => {
    setRasterBudget(context.webContentsId, input);
  });

// A wheel over a shown page that reached the window rather than the page
// (aimed at the page's element, or at another of the window's inside its box),
// told by the pool at most once every 30 seconds a page. See
// docs/follow-ups/pages-that-stop-taking-the-wheel.md.
const noteWheelMissedPage = base
  .input(
    z.object({
      asleep: z.boolean(),
      opacity: z.string(),
      /** The window's own element the wheel was aimed at, when not the page's. */
      over: z.string().max(200).optional(),
      pointerEvents: z.string(),
      /**
       * What turned presses off for the window's pages as the wheel came: a
       * held tab or gutter, a modal layer, or nothing. A page off presses
       * with nothing turning them off was left so by its slot.
       */
      pressesOffBy: z.enum(["held", "modal", "nothing"]),
      targetId: BrowserTargetIdSchema,
      visibility: z.string(),
    }),
  )
  .handler(({ input }) => {
    log.warn(
      `wheel missed page targetId=${input.targetId} asleep=${String(input.asleep)} opacity=${input.opacity} pointerEvents=${input.pointerEvents} pressesOffBy=${input.pressesOffBy} visibility=${input.visibility}${input.over ? ` over=${input.over}` : ""}`,
    );
  });

// A chat on screen that a person's wheels did not scroll, though it had room.
// Told by the window at most once every 30 seconds. See
// docs/follow-ups/chats-that-stop-scrolling.md.
const noteChatStuck = base
  .input(
    z.object({
      /** How far the wheels turned, in px: down is positive. */
      down: z.number(),
      framed: z.boolean(),
      /** What the chat's scroller was doing (`ScrollMode`). */
      mode: z.string().max(20),
      /** The window's own element over the chat the wheels were aimed at, when not the chat. */
      over: z.string().max(200).optional(),
      overflow: z.string().max(20),
      room: z.number(),
      /** How many times it scrolled all the same, ending where it began. */
      scrolls: z.number(),
      scrollTop: z.number(),
      wheels: z.number(),
    }),
  )
  .handler(({ input }) => {
    log.warn(
      `wheel moved no chat scrollTop=${input.scrollTop} room=${input.room} wheels=${input.wheels} down=${input.down} scrolls=${input.scrolls} mode=${input.mode} overflow=${input.overflow} framed=${String(input.framed)}${input.over ? ` over=${input.over}` : ""}`,
    );
  });

// A key a person pressed with the window in front that nothing took: the
// keyboard was on the window's body, in a part out of sight, or on a page's
// element its guest had let go of. Told by the window once each time the
// keyboard ends up nowhere. Only named keys are told, never what a key types.
// See docs/follow-ups/keys-that-go-nowhere.md.
const noteKeyWentNowhere = base
  .input(
    z.object({
      /** What the keyboard was on: the body, a part out of sight, or a page's element. */
      held: z.enum(["body", "hidden", "page"]),
      /** A named key (`ArrowRight`), or `typing` for any key that types. */
      key: z.string().max(40),
      /** What the window's last press was on, by role or tag, and how long before. */
      lastPress: z
        .object({ ago: z.number(), on: z.string().max(40) })
        .optional(),
      pageOnScreen: z.boolean(),
    }),
  )
  .handler(({ input }) => {
    log.warn(
      `key went nowhere key=${input.key} held=${input.held} pageOnScreen=${String(input.pageOnScreen)}${input.lastPress ? ` lastPress=${input.lastPress.on} pressAgo=${Math.round(input.lastPress.ago)}ms` : ""}`,
    );
  });

// A Command or Control chord the window let through with the keyboard off
// any text field: logged when no menu item can answer it either, so the press
// did nothing. Told by the window at most once every 30 seconds.
// See docs/follow-ups/keys-that-go-nowhere.md.
let isChordLogOff = false;
const noteChordLeftAlone = base
  .input(
    z.object({
      alt: z.boolean(),
      code: z.string().max(40),
      control: z.boolean(),
      /** What had the keyboard, by role or tag. */
      held: z.string().max(40),
      key: z.string().max(40),
      meta: z.boolean(),
      shift: z.boolean(),
    }),
  )
  .handler(({ input }) => {
    const menu = menuAnswerFor(Menu.getApplicationMenu(), input, {
      isMac: process.platform === "darwin",
    });
    if (menu === "enabled" || isChordLogOff) {
      return;
    }
    if (menu === "unread") {
      isChordLogOff = true;
      log.error(
        "shortcut log off: this Electron gives no chord for the menu's role items (getDefaultRoleAccelerator)",
      );
      return;
    }
    const chord = [
      input.control && "Ctrl",
      input.alt && "Alt",
      input.shift && "Shift",
      input.meta && "Meta",
      input.key.length === 1 ? input.key.toUpperCase() : input.key,
    ]
      .filter(Boolean)
      .join("+");
    log.warn(
      `shortcut did nothing chord=${chord} held=${input.held} menu=${menu}`,
    );
  });

// The browser panel's device-preview menu calls this on every show and on
// every device change; `device: null` clears emulation (also the no-op-safe
// default that self-heals a guest left emulated by a stale session).
const setEmulatedDevice = base
  .input(
    z.object({
      device: z
        .object({
          height: z.number(),
          scale: z.number(),
          width: z.number(),
        })
        .nullable(),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    getBrowserViewManager().setEmulatedDevice(input.targetId, input.device);
  });

/**
 * A browser tab's page named its own icons: one is kept as its site's, so a
 * site the person opened draws its mark everywhere, and the one history
 * records for the page is kept as the page's (`page-icons.ts`). `stored` says
 * either is new, so the site's pages are drawn again.
 */
const rememberPageIcon = base
  .input(z.object({ iconUrls: z.array(z.string()), pageUrl: z.string() }))
  .output(z.object({ stored: z.boolean() }))
  .handler(async ({ input }) => {
    const deps = siteIconDeps();
    const [site, page] = await Promise.all([
      keepPageIcon(
        { ...input, theme: nativeTheme.shouldUseDarkColors ? "dark" : "light" },
        deps,
      ),
      rememberRecordedPageIcon(input.pageUrl, deps),
    ]);
    return { stored: site || page };
  });

/** What a person can do to a download on the browser's list. */
const downloads = {
  cancel: base.input(z.object({ id: z.string() })).handler(({ input }) => {
    cancelDownload(input.id);
  }),
  clear: base.handler(() => {
    clearDownloads();
  }),
  pause: base.input(z.object({ id: z.string() })).handler(({ input }) => {
    pauseDownload(input.id);
  }),
  remove: base.input(z.object({ id: z.string() })).handler(({ input }) => {
    removeDownload(input.id);
  }),
  resume: base.input(z.object({ id: z.string() })).handler(({ input }) => {
    resumeDownload(input.id);
  }),
  /** Downloads a stopped or failed one again, in the in-app browser's session. */
  retry: base.input(z.object({ id: z.string() })).handler(async ({ input }) => {
    await retryDownload(input.id, (download, from) =>
      retryDownloadFrom(
        configureGuestSession(browserSessionDir()),
        download,
        from,
      ),
    );
  }),
};

/** What a page's menu asks of the main process. */
const page = {
  /** The system's print dialog for a page, by its guest's contents id. */
  print: base
    .input(z.object({ webContentsId: z.number() }))
    .handler(({ input }) => printPageById(input.webContentsId)),
  /** Asks where, then saves the page, by its guest's contents id. */
  saveAs: base
    .input(z.object({ webContentsId: z.number() }))
    .handler(({ context, input }) =>
      savePageAs({
        callerId: context.webContentsId,
        webContentsId: input.webContentsId,
      }),
    ),
  /** False where the system has no share menu (off the Mac). */
  share: base
    .input(z.object({ url: z.string().min(1) }))
    .output(z.object({ shown: z.boolean() }))
    .handler(({ context, input }) => ({
      shown: sharePage({ callerId: context.webContentsId, url: input.url }),
    })),
  /** Opens a web page's source in a tab after it, by its guest's contents id. */
  viewSource: base
    .input(z.object({ webContentsId: z.number() }))
    .handler(({ input }) => {
      viewPageSource(input.webContentsId);
    }),
};

/**
 * The person's answer to a page's sign-in: what they typed, or null for
 * Cancel. Handed to Chromium and kept nowhere else.
 */
const answerSignIn = base
  .input(
    z.object({
      credentials: z
        .object({ password: z.string(), username: z.string() })
        .nullable(),
      id: z.string(),
    }),
  )
  .handler(({ input }) => {
    guestSignIns.answer(input.id, input.credentials);
  });

/**
 * The person's pick of a certificate to identify them to a site, by its
 * fingerprint, or null for Cancel, which sends none.
 */
const answerCertificateRequest = base
  .input(z.object({ fingerprint: z.string().nullable(), id: z.string() }))
  .handler(({ input }) => {
    guestCertificateRequests.answer(input.id, input.fingerprint);
  });

/** The person's pick of a screen or window for a page to share, by its id, or null for Cancel. */
const answerScreenShare = base
  .input(z.object({ id: z.string(), sourceId: z.string().nullable() }))
  .handler(({ input }) => {
    screenShares.answer(input.id, input.sourceId);
  });

/**
 * A close of these tabs the person asked for: each page among them that asks
 * before it goes is brought up and asked whether to leave. True to close.
 */
const askBeforeClosingPages = base
  .input(z.object({ targetIds: z.array(BrowserTargetIdSchema) }))
  .handler(({ input }) =>
    getBrowserViewManager().askBeforeClosingPages({
      targetIds: input.targetIds,
    }),
  );

const answerPageDialog = base
  .input(
    z.object({
      answer: z.union([
        z.object({ accept: z.literal(false) }),
        z.object({ accept: z.literal(true), text: z.string().optional() }),
      ]),
      id: z.string(),
    }),
  )
  .handler(({ input }) => {
    pageDialogs.answer(input.id, input.answer);
  });

/** Wait on a page that stopped responding: it gets its time again. */
const waitForHungPage = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    pageHangs.wait(input.targetId);
  });

/** Keep running, on the bar over a busy page: its mark goes until it loads another document. */
const keepBusyPage = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    keepBusyPageRunning(input.targetId);
  });

/** Reload on a page that stopped responding, which ends its renderer. */
const reloadHungPage = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    pageHangs.reload(input.targetId);
  });

/**
 * Stop on a page using the microphone or camera: its tracks end, and it
 * needs a fresh click to have them again.
 */
const stopPageCapture = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    stopCapture(input.targetId);
  });

/** Stop sharing on a page sharing a screen or window: the share ends, and the page needs a fresh click to share again. */
const stopPageScreenShare = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    stopScreenShare(input.targetId);
  });

/** Pause or Resume on a page in a call: its tracks stay, sending silence and a black picture while paused. */
const pausePageCapture = base
  .input(z.object({ paused: z.boolean(), targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    pauseCapture(input.targetId, input.paused);
  });

/**
 * The person's answer to a page's ask for the microphone or camera, with the
 * devices they picked in it by name.
 */
const answerPageCapture = base
  .input(
    z.object({
      answer: z.enum(["always", "dismiss", "never", "once"]),
      devices: z.object({
        audio: z.string().optional(),
        video: z.string().optional(),
      }),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    answerAsk(input.targetId, input);
  });

/** What the page's site gets of one device from now on, set from its mark. */
const setPageCaptureSetting = base
  .input(
    z.object({
      setting: z.enum(["allow", "ask", "block"]),
      targetId: BrowserTargetIdSchema,
      type: z.enum(["audio", "video"]),
    }),
  )
  .handler(({ input }) => {
    setSiteCapture(input.targetId, input.type, input.setting);
  });

/**
 * Asks the system for what the ask's preview is about to show, the way a
 * page's grant does: the device it refused the app, or null.
 */
const askSystemForCapture = base
  .input(z.object({ audio: z.boolean(), video: z.boolean() }))
  .output(z.enum(["camera", "microphone"]).nullable())
  .handler(({ input }) =>
    systemRefusal([
      ...(input.audio ? (["audio"] as const) : []),
      ...(input.video ? (["video"] as const) : []),
    ]),
  );

/** Reload on a page refused by its site's settings, after the person changed them. */
const reloadPageForCapture = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    reloadCapturePage(input.targetId);
  });

/**
 * What is selected in a tab's page and the text field its cursor is in,
 * whichever frame they are in, for a message sent beside it.
 */
const readPageWords = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) =>
    getBrowserViewManager().readPageWords(input.targetId),
  );

/** What is at a point of a tab's local page, for the comment asked for there. */
const pageSpot = base
  .input(
    z.object({
      selectionText: z.string(),
      targetId: BrowserTargetIdSchema,
      x: z.number(),
      y: z.number(),
    }),
  )
  .handler(({ context, input: { targetId, ...press } }) =>
    isForHost(context.webContentsId, targetId)
      ? getBrowserViewManager().readPageSpot(targetId, press)
      : null,
  );

/** Whether a tab's page keeps a sideways swipe for itself at a point from its corner, in the window's CSS px. */
const pageKeepsSwipe = base
  .input(
    z.object({ targetId: BrowserTargetIdSchema, x: z.number(), y: z.number() }),
  )
  .output(z.boolean())
  .handler(({ context, input: { targetId, x, y } }) => {
    const zoom =
      electronWebContents.fromId(context.webContentsId)?.getZoomFactor() ?? 1;
    return isForHost(context.webContentsId, targetId)
      ? getBrowserViewManager().pageKeepsSwipe(targetId, {
          x: x * zoom,
          y: y * zoom,
        })
      : false;
  });

/**
 * Allow on a page that asked for the microphone or camera with no click to
 * go on: its site may have them in that tab, and the page loads again.
 */
const allowPageCapture = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    allowCapture(input.targetId);
  });

/** The person's answer to a page's ask for the computer's location. */
const answerPageLocation = base
  .input(
    z.object({
      answer: z.enum(["always", "dismiss", "never", "once"]),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    answerLocationAsk(input.targetId, input.answer);
  });

/** What the page's site gets of the location from now on, set from its mark. */
const setPageLocationSetting = base
  .input(
    z.object({
      setting: z.enum(["allow", "ask", "block"]),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    setSiteLocation(input.targetId, input.setting);
  });

/** Allow on a page that asked for the location with no click to go on: its site may have it in that tab, and the page loads again. */
const allowPageLocation = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    allowLocation(input.targetId);
  });

/** Reload on a page refused the location by its site's setting or the system, after the person changed it. */
const reloadPageForLocation = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    reloadLocationPage(input.targetId);
  });

/**
 * "Continue" on a page refused for its certificate: trusts that certificate
 * for its site until the app quits and loads the page again.
 */
const continueDespiteCertificate = base
  .input(z.object({ targetId: BrowserTargetIdSchema, url: z.string() }))
  .output(z.object({ continued: z.boolean() }))
  .handler(({ input }) => ({
    continued: getBrowserViewManager().continueDespiteCertificate(
      input.targetId,
      input.url,
    ),
  }));

/**
 * Re-enable warnings on the site card of a page whose certificate a person
 * let through: the site is trusted no more, and its tabs load again.
 */
const reenableCertificateWarnings = base
  .input(z.object({ host: z.string() }))
  .output(z.object({ reenabled: z.boolean() }))
  .handler(async ({ input }) => ({
    reenabled: await getBrowserViewManager().reenableCertificateWarnings(
      input.host,
    ),
  }));

/** The certificate a host last presented, for the site card's Certificate page. */
const certificateOf = base
  .input(z.object({ hostname: z.string() }))
  .output(
    z
      .object({
        fingerprint: z.string(),
        issuedBy: z.string(),
        issuedTo: z.string(),
        validExpiry: z.number(),
        validStart: z.number(),
      })
      .nullable(),
  )
  .handler(({ input }) => pageCertificates.of(input.hostname) ?? null);

/**
 * How a tab's last page load ended, read by its panel once it is listening,
 * since a first load can fail before then.
 */
const lastLoad = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => getBrowserViewManager().lastLoadOf(input.targetId));

/**
 * Asks macOS for Local Network access for the app by connecting to the local
 * address a page could not reach, and answers whether a connection went
 * through within the minute, the page's cue to load again.
 */
const askLocalNetworkAccess = base
  .input(z.object({ url: z.string() }))
  .output(z.object({ reached: z.boolean() }))
  .handler(async ({ input }) => ({
    reached:
      process.platform === "darwin" && (await reachLocalAddress(input.url)),
  }));

/**
 * What the search engine would finish words typed into the address field as.
 * From here rather than the renderer, whose page policy keeps every request
 * at home.
 */
const searchSuggestions = base
  .input(z.object({ query: z.string().min(1).max(200) }))
  .output(SearchSuggestionsSchema)
  .handler(({ input, signal }) => {
    const preferences = getWorkspacePreferences();
    if (!preferences.get("suggestSearches")) {
      return { searches: [], sites: [] };
    }
    return suggestSearches(configureGuestSession(browserSessionDir()), {
      engine: preferences.get("searchEngine"),
      locale: app.getLocale(),
      query: input.query,
      signal,
    });
  });

// A popup's tab, which has no `<webview>`: the window places its view, reads
// its state and drives it through main (`popup-pool.ts`).
const popupInput = z.object({ targetId: BrowserTargetIdSchema });
const popupPage = (webContentsId: number, targetId: BrowserTargetId) =>
  isForHost(webContentsId, targetId)
    ? (getBrowserViewManager().popupOf(targetId)?.page ?? null)
    : null;
const popup = {
  place: base
    .input(
      popupInput.extend({
        bounds: z
          .object({
            height: z.number(),
            width: z.number(),
            x: z.number(),
            y: z.number(),
          })
          .nullable(),
      }),
    )
    .handler(({ context, input }) => {
      if (isForHost(context.webContentsId, input.targetId)) {
        getBrowserViewManager().placePopup(input.targetId, input.bounds);
      }
    }),
  /** Moves the keyboard into the popup's page, or from it back to the window's. */
  moveKeyboard: base
    .input(popupInput.extend({ intoPage: z.boolean() }))
    .handler(({ context, input }) => {
      if (isForHost(context.webContentsId, input.targetId)) {
        getBrowserViewManager().movePopupKeyboard(
          input.targetId,
          input.intoPage,
        );
      }
    }),
  /**
   * The agent's overlay over a popup (`popup-agent-overlay.ts`), laid over
   * it while the window listens here, yielding a press of its X.
   */
  agentOverlay: base
    .input(
      popupInput.extend({
        look: z.object({
          chip: z.object({
            background: z.string(),
            border: z.string(),
            color: z.string(),
          }),
          glow: z.string(),
          label: z.string(),
          words: z.object({ dismiss: z.string(), label: z.string() }),
        }),
      }),
    )
    .handler(async function* ({ context, input, signal }) {
      if (!isForHost(context.webContentsId, input.targetId)) {
        return;
      }
      const close = getBrowserViewManager().overlayPopup(
        input.targetId,
        input.look,
        () => {
          publisher.publish("browser.popup-agent-overlay-dismiss", {
            targetId: input.targetId,
          });
        },
      );
      if (!close) {
        return;
      }
      try {
        for await (const event of publisher.subscribe(
          "browser.popup-agent-overlay-dismiss",
          { signal },
        )) {
          if (event.targetId === input.targetId) {
            yield { dismiss: true };
          }
        }
      } finally {
        close();
      }
    }),
  state: base
    .input(popupInput)
    .handler(
      ({ context, input }) =>
        (isForHost(context.webContentsId, input.targetId)
          ? getBrowserViewManager().popupOf(input.targetId)?.state
          : undefined) ?? null,
    ),
  act: base
    .input(
      popupInput.extend({
        act: z.enum([
          "back",
          "clearHistory",
          "devTools",
          "forward",
          "reload",
          "reloadIgnoringCache",
          "stop",
        ]),
      }),
    )
    .handler(({ context, input }) => {
      const popupContents = popupPage(context.webContentsId, input.targetId);
      if (!popupContents) {
        return;
      }
      const history = popupContents.navigationHistory;
      switch (input.act) {
        case "back": {
          history.goBack();
          return;
        }
        case "clearHistory": {
          history.clear();
          return;
        }
        case "devTools": {
          popupContents.openDevTools({ mode: "detach" });
          return;
        }
        case "forward": {
          history.goForward();
          return;
        }
        case "reload": {
          popupContents.reload();
          return;
        }
        case "reloadIgnoringCache": {
          popupContents.reloadIgnoringCache();
          return;
        }
        case "stop": {
          popupContents.stop();
          return;
        }
      }
    }),
  load: base
    .input(popupInput.extend({ url: z.string() }))
    .handler(async ({ context, input }) => {
      await popupPage(context.webContentsId, input.targetId)?.loadURL(
        input.url,
      );
    }),
  run: base
    .input(popupInput.extend({ code: z.string() }))
    .handler(
      async ({ context, input }): Promise<unknown> =>
        popupPage(context.webContentsId, input.targetId)?.executeJavaScript(
          input.code,
        ),
    ),
  find: base
    .input(
      popupInput.extend({
        findNext: z.boolean().optional(),
        forward: z.boolean().optional(),
        text: z.string(),
      }),
    )
    .handler(({ context, input }) => {
      const { findNext, forward, targetId, text } = input;
      popupPage(context.webContentsId, targetId)?.findInPage(text, {
        ...(findNext === undefined ? {} : { findNext }),
        ...(forward === undefined ? {} : { forward }),
      });
    }),
  stopFind: base
    .input(
      popupInput.extend({
        action: z.enum([
          "activateSelection",
          "clearSelection",
          "keepSelection",
        ]),
      }),
    )
    .handler(({ context, input }) => {
      popupPage(context.webContentsId, input.targetId)?.stopFindInPage(
        input.action,
      );
    }),
  setZoom: base
    .input(popupInput.extend({ factor: z.number().positive() }))
    .handler(({ context, input }) => {
      if (popupPage(context.webContentsId, input.targetId)) {
        getBrowserViewManager().zoomGuest(input.targetId, input.factor);
      }
    }),
  capture: base.input(popupInput).handler(async ({ context, input }) => {
    const popupContents = popupPage(context.webContentsId, input.targetId);
    if (!popupContents) {
      return null;
    }
    const image = await popupContents.capturePage(undefined, {
      stayHidden: true,
    });
    return image.isEmpty() ? null : image.toDataURL();
  }),
};

/** Undoes an agent's `adblock off` in one tab, from the shield. */
const turnOnAdBlocking = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    guests.setAdBlocking([input.targetId], true);
    adBlockingChanged();
  });

/** Lets a page a person opened from the window play sound, unless they muted it. */
const allowPageSound = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    if (isForHost(context.webContentsId, input.targetId)) {
      getBrowserViewManager().allowSound(input.targetId);
    }
  });

/**
 * Lets the page of a tab the person went back to, or that a window came up
 * with, play sound as it comes up. A page some window already has is moving to
 * a new one rather than restored, and keeps the sound it had (`carrySound`).
 * A window drawing a tab just opened asks for its guest too, and that one's
 * sound is the open's to say (`TabGuestOpen`), so it is left alone.
 */
const hearPageOnReturn = base
  .input(
    z.object({
      reason: z.enum(["restore", "return"]),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ context, input }) => {
    const isMoving =
      input.reason === "restore" &&
      getAppWindows().some(({ webContents }) =>
        isForHost(webContents.id, input.targetId),
      );
    if (
      !isMoving &&
      !isForHost(context.webContentsId, input.targetId) &&
      !isGuestOnTheWay(input.targetId)
    ) {
      hearOnReturn(input.targetId);
    }
  });

/** Mutes or unmutes pages from a speaker the person clicked: a tab's, the address field's, or a tab group's. */
const setPageSoundMuted = base
  .input(
    z.object({
      muted: z.boolean(),
      targetIds: z.array(BrowserTargetIdSchema),
    }),
  )
  .handler(({ input }) => {
    getBrowserViewManager().setSoundMutedByPerson(input.targetIds, input.muted);
  });

/** A press on the controls of the sidebar's card. */
const controlNowPlaying = base
  .input(
    z.object({
      action: z.enum(["nexttrack", "pause", "play", "previoustrack"]),
      targetId: BrowserTargetIdSchema,
    }),
  )
  .handler(({ input }) => {
    controlPlayer(input.targetId, input.action);
  });

/** The X on the sidebar's card: the card goes, and the page plays on. */
const closeNowPlaying = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) => {
    closeCard(input.targetId);
  });

/** Brings up the page the sidebar's card is about, in the window that has its tab. */
const showNowPlaying = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ context, input }) => {
    const { targetId } = input;
    const host = getAppWindows().find(({ webContents }) =>
      isForHost(webContents.id, targetId),
    );
    if (host && host.webContents.id !== context.webContentsId) {
      focusAppWindow(host.webContents.id);
    }
    publisher.publish("browser.show-page", { targetId });
  });

export const browser = {
  allowPageCapture,
  allowPageLocation,
  allowPageSound,
  hearPageOnReturn,
  answerPageCapture,
  answerPageLocation,
  answerPageDialog,
  answerCertificateRequest,
  answerScreenShare,
  answerSignIn,
  askBeforeClosingPages,
  askSystemForCapture,
  certificateOf,
  continueDespiteCertificate,
  reenableCertificateWarnings,
  pausePageCapture,
  keepBusyPage,
  reloadHungPage,
  reloadPageForCapture,
  reloadPageForLocation,
  setPageCaptureSetting,
  setPageLocationSetting,
  stopPageCapture,
  stopPageScreenShare,
  waitForHungPage,
  downloads,
  events,
  lastLoad,
  askLocalNetworkAccess,
  live,
  open,
  page,
  popup,
  pageKeepsSwipe,
  pageSpot,
  readPageWords,
  rememberPageIcon,
  searchSuggestions,
  setEmulatedDevice,
  setPageSoundMuted,
  closeNowPlaying,
  controlNowPlaying,
  showNowPlaying,
  syncFailureShown,
  syncFocus,
  syncGuestShown,
  spareTaken,
  zoomGuest,
  zoomGuestAlone,
  rejoinSiteZoom,
  zoomsItself,
  keepHistory,
  reopenPages,
  clearHistory,
  movePage,
  syncGuestSurface,
  returnsKeyboard,
  syncHostFocus,
  syncRasterBudget,
  syncWindowInView,
  noteChordLeftAlone,
  noteChatStuck,
  noteKeyWentNowhere,
  noteWheelMissedPage,
  turnOnAdBlocking,
};
