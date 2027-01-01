import {
  guideStarted as noteGuideStarted,
  noteGuideChatStatuses,
} from "@/electron-main/browser-view/guide-window";
import { noteChatOnScreen } from "@/electron-main/lib/agent-completion-notifications";
import { noteDrawn as noteLoadDrawn } from "@/electron-main/lib/load-note";
import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import {
  noteLayoutShifts as logLayoutShifts,
  noteSlowChatOpen as logSlowChatOpen,
  noteSlowFrames as logSlowFrames,
  noteSlowInteractions as logSlowInteractions,
} from "@/electron-main/lib/slow-frames";
import {
  macSetWakeOnlyAreas,
  refuseSwipe,
} from "@/electron-main/lib/mac-native";
import { asksOfOutsideLink } from "@/electron-main/lib/outside-links";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { outsideOpensOf } from "@/electron-main/windows/app-window-asks";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { readTabGroupsOnOtherComputers } from "@/electron-main/windows/tab-groups-file";
import {
  askWindow,
  bringForwardOtherWindow,
  mergeAllWindows,
  openNewAppWindow,
  otherAppWindows,
  canReopenClosedAppWindow,
  reopenClosedAppWindow,
  reopenWhereGroupMoved,
  showInOtherWindow as showElsewhere,
  tabGroupsInOtherWindows,
  phoneChatListed as notePhoneChatListed,
  gettingStartedListed as noteGettingStartedListed,
  tabShown as noteTabShown,
  takeLaunchSweep as takeSweep,
  takePendingAppWindowAsks,
} from "@/electron-main/windows/app-window";
import {
  endTabCarry as endCarry,
  moveTabNow,
  noteTabCarry as noteCarry,
  placeGroupTabCarry as placeGroupCarry,
  startTabCarry as startCarry,
  tabCarryPictured,
  tabCarryViewOf,
} from "@/electron-main/windows/tab-carry";
import {
  ClosedTabSchema,
  HeldLandingSchema,
  TabMoveDestinationSchema,
  TabSchema,
  TabStandingSchema,
} from "@/shared/tabs";
import {
  getKeptState,
  setKeptState,
} from "@/electron-main/stores/workspace/kept-state";
import { RECENT_CHATS_KEY } from "@/shared/kept-state";
import { SlowChatOpenSchema } from "@/shared/slow-chat-open";
import { SlowFramesSchema } from "@/shared/slow-frames";
import { PressesOffBySchema, SystemPressSchema } from "@/shared/system-press";
import { LayoutShiftsSchema } from "@/shared/layout-shifts";
import { SlowInteractionsSchema } from "@/shared/slow-interactions";
import { distinct, liveRead } from "@instrument-org/workspace/rpc";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import {
  menuBarRowsOf,
  noteDrawsMenuBar,
  pressMenuBarRow,
} from "@/electron-main/menus/menu-bar";
import {
  noteCommandsAnswered as noteAnswered,
  noteMenuActions as noteOffered,
} from "@/electron-main/menus/surface-answers";
import { MENU_ACTION_IDS } from "@/shared/menu-actions";
import { SURFACE_COMMANDS } from "@/shared/surface-commands";
import { BrowserWindow, Menu, webContents } from "electron";
import { z } from "zod";
import { takeBackReplacedDrafts } from "@/electron-main/getting-started/make-getting-started";

const PointSchema = z.object({ x: z.number(), y: z.number() });

const AskSchema = z.discriminatedUnion("type", [
  z.object({
    fromOutside: z.literal(true).optional(),
    hostPath: z.string(),
    place: z.string().optional(),
    type: z.literal("openFile"),
  }),
  z.object({
    fromOutside: z.literal(true).optional(),
    href: z.string(),
    type: z.literal("openScreen"),
  }),
  z.object({
    fromOutside: z.literal(true).optional(),
    hrefs: z.array(z.string()),
    left: z.array(z.string()).optional(),
    right: z.array(z.string()).optional(),
    type: z.literal("openOutsideLink"),
  }),
  z.object({
    fromOutside: z.literal(true).optional(),
    group: z.string().optional(),
    hrefs: z.array(z.string()),
    left: z.array(z.string()).optional(),
    project: z.string().optional(),
    right: z.array(z.string()).optional(),
    type: z.literal("openGroup"),
  }),
  z.object({ count: z.number(), type: z.literal("notOpened") }),
  z.object({
    host: z.string(),
    type: z.literal("pageNotOpened"),
    why: z.enum(["noAnswer", "notKept"]),
  }),
  z.object({
    shape: z.string(),
    type: z.literal("linkNotOpened"),
    unknownNoun: z.boolean(),
  }),
  z.object({
    fromOutside: z.literal(true).optional(),
    project: z.string().optional(),
    type: z.literal("newChat"),
    words: z.string(),
  }),
  z.object({ type: z.literal("openNewChat") }),
  z.object({
    type: z.literal("checkForUpdates"),
    version: z.string().optional(),
  }),
  z.object({
    byAgent: z.literal(true).optional(),
    closed: ClosedTabSchema.optional(),
    entry: z.string(),
    isOnScreen: z.boolean().optional(),
    type: z.literal("reopenClosed"),
  }),
]);

const events = {
  /** What a swipe, a thumb button, a menu chord, or a link from outside asked of the window. */
  command: base.handler(async function* ({ context, signal }) {
    for await (const { command, webContentsId } of publisher.subscribe(
      "window.command",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield command;
      }
    }
  }),
  /** A row picked from the window's native menu over a link in text being edited, by its id. */
  openMenuLink: base.handler(async function* ({ context, signal }) {
    for await (const { id, webContentsId } of publisher.subscribe(
      "window.open-menu-link",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield { id };
      }
    }
  }),
  /** Listen from Here was picked in the window's native menu. */
  listenFromHere: base.handler(async function* ({ context, signal }) {
    for await (const { webContentsId } of publisher.subscribe(
      "window.listen-from-here",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield null;
      }
    }
  }),
  /** Each press macOS gave this window, for it to say which it never heard. */
  systemPress: base.handler(async function* ({ context, signal }) {
    for await (const { press, webContentsId } of publisher.subscribe(
      "window.system-press",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield press;
      }
    }
  }),
  /** Each step of a two-finger swipe over this window that nothing under it used to scroll. */
  trackpadSwipe: base.handler(async function* ({ context, signal }) {
    for await (const { swipe, webContentsId } of publisher.subscribe(
      "window.trackpad-swipe",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield swipe;
      }
    }
  }),
  /** What this window's strip shows of a tab held by the pointer. */
  tabCarry: base.handler(async function* ({ context, signal }) {
    const now = tabCarryViewOf(context.webContentsId);
    if (now) {
      yield now;
    }
    for await (const { view, webContentsId } of publisher.subscribe(
      "window.tab-carry",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield view;
      }
    }
  }),
};

/**
 * What links and files from outside the app asked for while this window was
 * still opening, which the command stream could not carry to it. Asked once,
 * as the window comes up. Nothing while setup is up: what waits for it goes
 * out over the command stream once it is done.
 */
const takePending = base
  .output(z.array(AskSchema))
  .handler(({ context }) => takePendingAppWindowAsks(context.webContentsId));

/** The other windows, for what a tab's menu can move it to. */
const others = base.handler(async function* ({ context, signal }) {
  yield* liveRead({
    changes: [publisher.subscribe("windows.changed", { signal })],
    read: () => otherAppWindows(context.webContentsId),
  });
});

/** The tab groups the other open windows have open, each window's by itself, as they change. */
const tabGroupsElsewhere = base.handler(async function* ({ context, signal }) {
  // Every tab change in any window says the groups changed; only a change to
  // which groups are open elsewhere goes out.
  yield* distinct(
    liveRead({
      changes: [
        publisher.subscribe("windows.changed", { signal }),
        publisher.subscribe("window.tab-groups-changed", { signal }),
      ],
      read: () => tabGroupsInOtherWindows(context.webContentsId),
    }),
  );
});

/**
 * A window of its own, opening on the inbox, or on a tab given it. One an
 * agent opens comes up behind the app the person is in, where that is
 * another. Answers whether one opened.
 */
const openNew = base
  .input(
    z
      .object({
        byAgent: z.boolean().optional(),
        tabs: z.array(TabSchema).optional(),
      })
      .optional(),
  )
  .handler(({ input }) => {
    const opened = openNewAppWindow(input?.tabs, {
      behindOtherApps: input?.byAgent === true,
    });
    return opened !== null;
  });

/** Whether a window closed lately can come back. */
const canReopenClosed = base.handler(() => canReopenClosedAppWindow());

/** The tab groups the workspace's other computers have open, for History to list. */
const tabGroupsOnOtherComputers = base.handler(() =>
  readTabGroupsOnOtherComputers(),
);

/**
 * Whatever closed last over every window (`reopenClosedAppWindow`): a window
 * closed lately, as it was, or another window's close; with `after`, only one
 * closed later than that. Answers whether one came back.
 */
const reopenClosed = base
  .input(z.object({ after: z.number().optional() }).optional())
  .handler(({ context, input }) =>
    reopenClosedAppWindow({
      after: input?.after,
      webContentsId: context.webContentsId,
    }),
  );

/**
 * Has a close on the asking window's list reopened in the open window its
 * tab group moved to (`reopenWhereGroupMoved`); false for the asking window
 * to reopen it itself.
 */
const reopenWhereItsGroupMoved = base
  .input(
    z.object({
      byAgent: z.literal(true).optional(),
      entry: z.string(),
      isOnScreen: z.boolean().optional(),
    }),
  )
  .output(z.boolean())
  .handler(({ context, input: { entry, ...asked } }) => {
    const window = getCallingWindow(context.webContentsId);
    return window !== null && reopenWhereGroupMoved(entry, window, asked);
  });

/**
 * Brings forward another open window's tab showing what an address shows,
 * with that window once it says it has the tab; false where none does, for
 * the asking window to open it itself.
 */
const showInOtherWindow = base
  .input(z.object({ href: z.string() }))
  .output(z.boolean())
  .handler(({ context, input }) =>
    showElsewhere(input.href, context.webContentsId),
  );

/** This window's answer to a `showTab` command: whether it had the tab and brought it up. */
const tabShown = base
  .input(z.object({ requestId: z.string(), shown: z.boolean() }))
  .handler(({ input }) => {
    noteTabShown(input.requestId, input.shown);
  });

/** A chat coming up in this window's tab, looked at long enough to count, or going down. */
const chatOnScreen = base
  .input(z.object({ chat: ChatIdSchema, up: z.boolean() }))
  .handler(({ context, input }) => {
    const contents = webContents.fromId(context.webContentsId);
    const window = contents && BrowserWindow.fromWebContents(contents);
    if (window) {
      noteChatOnScreen(window, input.chat, input.up);
    }
  });

/** This window's answer to a `guideStart` command: the draft the step's request is in, or null when it could not write it. */
const guideStarted = base
  .input(z.object({ draft: z.string().nullable(), requestId: z.string() }))
  .handler(({ input }) => {
    noteGuideStarted(input.requestId, input.draft);
  });

/** Where the chats this window lists stand, each as a guide's step reads it. */
const guideChatStatuses = base
  .input(
    z.object({
      statuses: z.record(
        z.string(),
        z.enum(["done", "not-started", "stopped", "waiting", "working"]),
      ),
    }),
  )
  .handler(({ input }) => {
    noteGuideChatStatuses(input.statuses);
  });

/** How many groups the calling window draws and screens it keeps, for the load line. */
const noteDrawn = base
  .input(
    z.object({
      drawnGroups: z.number().int().nonnegative(),
      keptScreens: z.number().int().nonnegative(),
    }),
  )
  .handler(({ context, input }) => {
    noteLoadDrawn(context.webContentsId, input);
  });

const commandMenuLog = createScopedLogger("command-menu");

/**
 * A row picked in the calling window's ⌘K, for the log: the kind of row
 * (never what it names), how and where it ran, and whether it brought up
 * another tab group.
 */
const noteCommandMenuPick = base
  .input(
    z.object({
      by: z.enum(["key", "click"]),
      otherGroup: z.boolean(),
      place: z.enum(["here", "newTab", "newWindow"]),
      row: z.string().max(64),
      switchToTab: z.boolean(),
    }),
  )
  .handler(({ input }) => {
    commandMenuLog.info(
      `pick row=${input.row} by=${input.by} place=${input.place} switchToTab=${String(input.switchToTab)} otherGroup=${String(input.otherGroup)}`,
    );
  });

/** A chat that was slow to come up in the calling window, for the log. */
const noteSlowChatOpen = base.input(SlowChatOpenSchema).handler(({ input }) => {
  logSlowChatOpen(input);
});

/** The calling window's slow frames over one stretch, for the log. */
const noteSlowFrames = base.input(SlowFramesSchema).handler(({ input }) => {
  logSlowFrames(input);
});

/** The calling window's slow interactions over one stretch, for the log. */
const noteSlowInteractions = base
  .input(SlowInteractionsSchema)
  .handler(({ input }) => {
    logSlowInteractions(input);
  });

/** How the calling window's contents moved by themselves over one stretch, for the log. */
const noteLayoutShifts = base.input(LayoutShiftsSchema).handler(({ input }) => {
  logLayoutShifts(input);
});

/**
 * A press on the asking window that did nothing (`missed-presses.ts`).
 * See docs/follow-ups/presses-that-do-nothing.md.
 */
const pressLog = createScopedLogger("presses");
const noteMissedPress = base
  .input(
    z.object({
      offBy: PressesOffBySchema,
      /** The control under it, by role or tag and the app's own marks, never its words. */
      on: z.string().max(80).optional(),
      press: SystemPressSchema,
      wasHeard: z.boolean(),
    }),
  )
  .handler(({ input: { offBy, on, press, wasHeard } }) => {
    pressLog.warn(
      `press did nothing heard=${String(wasHeard)} offBy=${offBy} at=${Math.round(press.x)},${Math.round(press.y)} view=${press.view} front=${String(press.isFront)}${on ? ` on=${on}` : ""}`,
    );
  });

/** This window's answer to a `listChat` command: the chat is in a tab group. */
const phoneChatListed = base
  .input(z.object({ chat: ChatIdSchema }))
  .handler(({ input }) => {
    notePhoneChatListed(input.chat);
  });

/** This window's answer to a `listGettingStarted` command, by the ask's id: the groups are listed. */
const gettingStartedListed = base
  .input(z.object({ id: z.string() }))
  .handler(({ input }) => {
    const answered = noteGettingStartedListed(input.id);
    if (answered !== undefined) {
      takeBackReplacedDrafts(answered.replacing);
    }
  });

/** What something on the calling window's side with the keyboard answers, for the menu bar to gray the rest. */
const noteCommandsAnswered = base
  .input(z.object({ answered: z.array(z.enum(SURFACE_COMMANDS)) }))
  .handler(({ context, input }) => {
    noteAnswered(context.webContentsId, input.answered);
  });

/** Which of the menu's actions (`MENU_ACTIONS`) the calling window offers now and their names, and what it closed lately. */
const noteMenuActions = base
  .input(
    z.object({
      closed: z.array(z.object({ id: z.string(), label: z.string() })),
      offered: z.array(
        z.object({ id: z.enum(MENU_ACTION_IDS), label: z.string() }),
      ),
    }),
  )
  .handler(({ context, input }) => {
    noteOffered(context.webContentsId, input);
  });

/** Whether this window is the one to clear what the launch left over. */
const takeLaunchSweep = base
  .output(z.boolean())
  .handler(({ context }) => takeSweep(context.webContentsId));

/** A tab moved from a menu, the way a drag let go there would move it: see `windows/tab-carry.ts`. */
const moveTab = base
  .input(
    z.object({
      isOnlyTab: z.boolean(),
      moving: TabStandingSchema,
      to: TabMoveDestinationSchema,
    }),
  )
  .handler(({ context, input }) =>
    moveTabNow({ ...input, webContentsId: context.webContentsId }),
  );

/** Every other window's tabs into the one in front. */
const mergeAll = base.input(z.void()).handler(() => {
  mergeAllWindows();
});

/** Starts carrying a tab: see `windows/tab-carry.ts`. */
const startTabCarry = base
  .input(
    z.object({
      grab: PointSchema,
      isOffRow: z.boolean(),
      isOnlyTab: z.boolean(),
      moving: TabStandingSchema,
      page: PointSchema.extend({
        height: z.number(),
        width: z.number(),
      }).optional(),
      pointInTab: z.number(),
      /** A picture of what is carried, taken before it left its place, and where in it the pointer holds it, as parts of its width and height. */
      taken: z
        .object({
          hold: PointSchema,
          image: z.string().startsWith("data:image/"),
        })
        .optional(),
    }),
  )
  // Answered once the window has been read for the picture that goes with
  // the pointer, so what the window shows next is never what is pictured.
  .handler(async ({ context, input }) => {
    const started = startCarry({
      ...input,
      webContentsId: context.webContentsId,
    });
    await tabCarryPictured();
    return started;
  });

const noteTabCarry = base
  .input(PointSchema.extend({ isOffRow: z.boolean() }))
  .handler(({ input }) => noteCarry(input));

/** The asking window in front of the others, as a tab group a link outside it named comes up. */
const bringForward = base.handler(({ context }) => {
  const window = getCallingWindow(context.webContentsId);
  if (!window || window.isDestroyed()) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
});

/** Another window with any of these tab groups open in front of the asking one, as it stands (`bringForwardOtherWindow`). */
const bringForwardOther = base
  .input(z.object({ groups: z.array(z.string()) }))
  .handler(({ context, input }) => {
    bringForwardOtherWindow(input.groups, context.webContentsId);
  });

/**
 * The window's menu as rows, for the menu bar the window draws for itself
 * where the system shows none, again each time main builds the menu. While
 * it is read, F10 and Alt open that bar.
 */
const menuBar = base.handler(async function* ({ context, signal }) {
  const stop = noteDrawsMenuBar(context.webContentsId);
  try {
    yield* liveRead({
      changes: [publisher.subscribe("menu.updated", { signal })],
      read: () => menuBarRowsOf(Menu.getApplicationMenu()),
    });
  } finally {
    stop();
  }
});

/** Runs the row of the window's menu with this id, pressed in the bar the window draws; false where the menu has no such row enabled. */
const pressMenuBar = base
  .input(z.object({ id: z.number() }))
  .output(z.boolean())
  .handler(({ context, input }) => {
    const window = getCallingWindow(context.webContentsId);
    return window ? pressMenuBarRow(input.id, window) : false;
  });

/** Where a tab group's tab held over this window lands here, from the window: none where it lands nowhere. */
const placeGroupTabCarry = base
  .input(z.object({ landing: HeldLandingSchema.nullable() }))
  .handler(({ context, input }) => {
    placeGroupCarry(context.webContentsId, input.landing ?? undefined);
  });

/** Lets the tab go, and says where it lands. */
const endTabCarry = base
  .input(
    z.object({
      canceled: z.boolean(),
      point: PointSchema.optional(),
    }),
  )
  .handler(({ input }) => endCarry(input));

/**
 * An `instrument://` link clicked in the window that none of its screens
 * opens, a `files` link naming several tabs above all: read as a link from
 * outside is, and put up in the window it was clicked in.
 */
const openLink = base
  .input(z.object({ url: z.string() }))
  .handler(async ({ context, input }) => {
    const window = getCallingWindow(context.webContentsId);
    if (!window) {
      return;
    }
    for (const ask of outsideOpensOf(await asksOfOutsideLink(input.url))) {
      askWindow(window, ask);
    }
  });

/** Gives the scroll of the two-finger swipe under way back to what is under the pointer. */
const refuseTrackpadSwipe = base.handler(({ context }) => {
  const contents = webContents.fromId(context.webContentsId);
  const window = contents ? BrowserWindow.fromWebContents(contents) : null;
  if (window) {
    refuseSwipe(Number(window.getMediaSourceId().split(":")[1]));
  }
});

/** Where in the asking window a click that brings it forward presses nothing (macOS). */
const wakeOnlyLog = createScopedLogger("wake-only-areas");
let saidNoWakeOnlyAreas = false;
const noteWakeOnlyAreas = base
  .input(
    z.object({
      areas: z.array(
        z.object({
          height: z.number(),
          width: z.number(),
          x: z.number(),
          y: z.number(),
        }),
      ),
    }),
  )
  .handler(({ context, input }) => {
    const contents = webContents.fromId(context.webContentsId);
    const window = contents ? BrowserWindow.fromWebContents(contents) : null;
    if (window) {
      const applied = macSetWakeOnlyAreas(
        Number(window.getMediaSourceId().split(":")[1]),
        input.areas,
      );
      if (applied === false && !saidNoWakeOnlyAreas) {
        saidNoWakeOnlyAreas = true;
        wakeOnlyLog.warn(
          "Chromium's page view was not found: a click that brings a window forward presses whatever is under it",
        );
      }
    }
  });

/** Whether the asking window is the one to open the person's recent chats as tab groups: the first ever to ask in this workspace. */
const takeRecentChats = base.output(z.boolean()).handler(() => {
  if (getKeptState("groups", RECENT_CHATS_KEY) !== undefined) {
    return false;
  }
  setKeptState("groups", RECENT_CHATS_KEY, true);
  return true;
});

export const window = {
  bringForward,
  bringForwardOther,
  canReopenClosed,
  chatOnScreen,
  endTabCarry,
  events,
  live: { menuBar, others, tabGroupsElsewhere },
  mergeAll,
  moveTab,
  noteCommandMenuPick,
  noteCommandsAnswered,
  noteDrawn,
  noteLayoutShifts,
  noteMenuActions,
  noteMissedPress,
  noteWakeOnlyAreas,
  refuseTrackpadSwipe,
  noteSlowChatOpen,
  noteSlowFrames,
  noteSlowInteractions,
  noteTabCarry,
  openLink,
  placeGroupTabCarry,
  openNew,
  reopenClosed,
  reopenWhereItsGroupMoved,
  tabGroupsOnOtherComputers,
  pressMenuBar,
  showInOtherWindow,
  startTabCarry,
  phoneChatListed,
  gettingStartedListed,
  tabShown,
  guideChatStatuses,
  guideStarted,
  takeLaunchSweep,
  takePending,
  takeRecentChats,
};
