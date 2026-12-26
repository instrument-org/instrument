import { logger } from "@/electron-main/lib/electron-logger";
import {
  type AgentCompletionNotificationMode,
  getWorkspacePreferences,
} from "@/electron-main/stores/workspace/preferences";
import {
  shownName,
  APP_NAME,
  NOTIFICATION_SOUNDS,
} from "@instrument-org/shared";
import {
  type Ask,
  type StoreId,
  type ChatId,
  type ChatAtWork,
  type DeviceId,
  askTargetName,
  dropOldDeviceNotices,
  isInPasswordsPlace,
  NOTICE_FRESH_MS,
  notificationLine,
  siteOf,
  settleIsNews,
  writeDeviceNotice,
} from "@instrument-org/workspace/electron";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { isScheduledRunUnderWay } from "@/electron-main/schedules/runs-under-way";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import { isAppInFront } from "@/electron-main/windows/app-in-front";
import {
  SEND_KEYS_TITLE,
  sendKeyTitle,
} from "@instrument-org/shared/key-address-copy";
import { app, BrowserWindow, Notification, powerMonitor } from "electron";
import { unique } from "radashi";

import { createChatNotifications } from "./chat-notifications";
import { followHost } from "./follow-host";
import { hostClient } from "./workspace-host-client";
import { type HostRunEnd, onHostEnd } from "./workspace-host-runs";
import { deleteNotice, saveNotice } from "./mac-native";
import { AWAY_AFTER_SECONDS, createPhoneNotices } from "./phone-notices";

const MAX_BUFFERED_COMPLETION_EVENTS = 100;

// Keep notifications reachable until dismissed or clicked so their event
// handlers stay alive.
const liveNotifications = new Set<Notification>();

const chatNotifications = createChatNotifications<BrowserWindow>();

/** Notes a chat coming up in a window's tab or going down, which takes its notifications away while that window has the keyboard. */
export function noteChatOnScreen(
  window: BrowserWindow,
  chat: ChatId,
  up: boolean,
) {
  chatNotifications.chatOnScreen(window, chat, {
    focused: window.isFocused(),
    up,
  });
}

/**
 * Chats whose running turn a phone's draft started, until the chat settles.
 * The person sent it away from this computer and reads the reply there, so
 * its settling tells of a card this computer has to answer and nothing else.
 */
const turnsFromPhone = new Set<ChatId>();

/** Notes that a phone's draft is starting the chat's turn. */
export function markTurnFromPhone(id: ChatId) {
  turnsFromPhone.add(id);
}

/** Takes back the note for a phone's draft whose send failed. */
export function unmarkTurnFromPhone(id: ChatId) {
  turnsFromPhone.delete(id);
}

/** A notice another computer's chat left for the one in use. */
type OtherComputersNotice =
  Awaited<
    ReturnType<HostClient["workspace"]["devices"]["notices"]>
  > extends AsyncIterable<(infer Notice)[]>
    ? Notice
    : never;

type Chat = NonNullable<
  Awaited<ReturnType<HostClient["workspace"]["chats"]["byId"]>>
>;

/** A folder card's buttons, in order, with the answer each gives. */
const FOLDER_BUTTONS = [
  { decision: "allowed", label: "Allow" },
  { decision: "declined", label: "Don’t allow" },
] as const;

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The card a notification says a chat waits on, as the person reads it, and
 * whether it gets Allow and Don’t allow: only a folder card open for this
 * computer to answer, the one answer a notification is the place for, and
 * not one for a folder of sign-ins, whose warning only the card shows. None
 * for a card this computer can't answer or one waiting on the system.
 * A print card is named, without buttons: what prints is on the card. A
 * question's line is its own words, and a sign-in or pick card's is its
 * title, each of those two only on the computer that asked, where the
 * signing in and the choosing happen.
 */
export function cardNotice(
  ask: Ask,
): { buttons: boolean; line: string } | undefined {
  if (ask.kind === "print") {
    return ask.here && ask.printing === undefined
      ? {
          buttons: false,
          line: `Print “${shownName(ask.file)}”?`,
        }
      : undefined;
  }
  if (ask.kind === "question") {
    const line = notificationLine(ask.question);
    return ask.answerable && line ? { buttons: false, line } : undefined;
  }
  if (ask.kind === "sign-in") {
    return ask.here && ask.answerable
      ? { buttons: false, line: signInLine(ask.apps) }
      : undefined;
  }
  if (ask.kind === "pick") {
    return ask.here
      ? { buttons: false, line: `Choose ${ask.what}` }
      : undefined;
  }
  if (!ask.answerable || ask.status !== "open" || ask.answered) {
    return undefined;
  }
  switch (ask.kind) {
    case "folder": {
      const name = askTargetName(ask.kind, ask.target);
      return {
        buttons: !isInPasswordsPlace(ask.target),
        line: ask.file
          ? `Can Instrument change ${name}?`
          : `Can Instrument use ${name}?`,
      };
    }
    case "app":
      return { buttons: false, line: `Can Instrument use ${ask.target}?` };
    case "admin":
      return { buttons: false, line: "Run as administrator?" };
    case "location":
      return { buttons: false, line: "Can Instrument use your location?" };
    case "page":
      return {
        buttons: false,
        line: `Waiting for you on ${siteOf(ask.page?.url) ?? "this page"}`,
      };
  }
}

/** What a sign-in card asks for: the apps to connect, or only for keys to go further. */
function signInLine(apps: Extract<Ask, { kind: "sign-in" }>["apps"]): string {
  // An app and a further connection of it are a row each, under one name.
  const names = unique(
    apps.flatMap(({ hosts, name }) => (hosts === undefined ? [name] : [])),
  );
  const [only] = apps;
  if (names.length === 0 && only?.hosts !== undefined) {
    return apps.length === 1
      ? sendKeyTitle({ app: only.name, hosts: only.hosts })
      : SEND_KEYS_TITLE;
  }
  return names.length <= 2
    ? `Connect ${LIST.format(names)}`
    : `Connect ${names.length} apps`;
}

/** The first card this computer can answer, which the chat waits on. */
export function cardToAnswer(asks: readonly Ask[]): Ask | undefined {
  return asks.find((one) =>
    one.kind === "pick" || one.kind === "print" ? one.here : one.answerable,
  );
}

/**
 * A settled chat's cards as the person finds them. A question is held,
 * answerable by nobody, while the turn that asked it runs, and its computer
 * writes it again without that as the turn ends, which may come after the
 * chat's settling is read: this computer's held questions read as let go.
 */
export function cardsAtRest(asks: readonly Ask[]): Ask[] {
  return asks.map((ask) => {
    if (ask.kind !== "question" || !ask.held || !ask.here) {
      return ask;
    }
    const { held: _held, ...shown } = ask;
    return { ...shown, answerable: ask.answered === undefined };
  });
}

/**
 * What a settled chat's notification says: what its turn ended on, under
 * the line of the first card this computer can answer when none of the
 * chat's notifications told of that card already, with whether the card
 * gets its buttons. The card's line alone for a turn that said nothing, and
 * nothing at all for one that also left no such card (a task steered, a
 * note read): that is not a reply, and the person was not waiting on it.
 */
export function settledNotice({
  asks,
  body,
  offered,
  platform,
}: {
  asks: readonly Ask[];
  /** The turn's last words. */
  body: string | undefined;
  offered: ReadonlySet<string>;
  platform: NodeJS.Platform;
}):
  | { body: string; card?: { buttons: boolean; id: string }; subtitle?: string }
  | undefined {
  const ask = cardToAnswer(asks);
  const notice = ask && !offered.has(ask.id) ? cardNotice(ask) : undefined;
  if (!ask || !notice) {
    return body === undefined ? undefined : { body };
  }
  const card = { buttons: notice.buttons, id: ask.id };
  // macOS puts the card's line over the reply; elsewhere it is the body.
  return platform === "darwin" && body !== undefined
    ? { body, card, subtitle: notice.line }
    : { body: notice.line, card };
}

/**
 * What the person's phone, or the computer they are using, is told of a
 * settled chat: the line of a card it waits on that neither was told of, or else its reply. Nothing
 * for a turn that said nothing and left no such card.
 */
export function phoneNotice({
  asks,
  body,
  told,
}: {
  asks: readonly Ask[];
  /** The turn's last words. */
  body: string | undefined;
  told: ReadonlySet<string>;
}): { askId?: string; body: string; kind: "done" | "needs-you" } | undefined {
  const ask = cardToAnswer(asks);
  const line = ask && !told.has(ask.id) ? cardNotice(ask)?.line : undefined;
  if (ask && line !== undefined) {
    return { askId: ask.id, body: line, kind: "needs-you" };
  }
  return body === undefined ? undefined : { body, kind: "done" };
}

/**
 * What the notification says when only chats that need the person are told
 * of (`needs-you`): what it says otherwise where that tells of a card, or that
 * the chat's turn broke off, which may have left no words. None for a chat
 * that finished.
 */
export function needsYouNotice({
  notice,
  status,
}: {
  /** What a settled chat's notification says otherwise. */
  notice: ReturnType<typeof settledNotice>;
  status: Chat["status"] | undefined;
}): ReturnType<typeof settledNotice> {
  if (notice?.card) {
    return notice;
  }
  return status === "failed" || status === "limited"
    ? { body: "Stopped before it finished" }
    : undefined;
}

/**
 * What a chat's notification says once a crash of the workspace's host
 * process cut its turn off: the chat's own line for that end.
 */
const CUT_OFF_BODY = `Interrupted when ${APP_NAME} ran into a problem`;

/**
 * The chats at work as the host last said them (`internal.chats.atWork`),
 * for the turns a run of the workspace's host process cut off by ending
 * without the app asking (`HostRunEnd.cutOff`): that run can no longer be asked, and the next one reads those
 * turns as interrupted with no settle to say so.
 */
export function createChatsAtWork() {
  let atWork: readonly ChatAtWork[] = [];
  return {
    /** Notes the chats at work as the host says them now. */
    note(chats: readonly ChatAtWork[]) {
      atWork = chats;
    },
    /**
     * The chats whose turns a run's end cut off: those at work, where it
     * ended without the app asking, and none otherwise. None are at work after it until
     * the next run's list says so.
     */
    ended(end: Pick<HostRunEnd, "cutOff">): readonly ChatAtWork[] {
      const cutOff = end.cutOff ? atWork : [];
      atWork = [];
      return cutOff;
    },
  };
}

/**
 * Tells the person of each chat whose turn a crash of the workspace's host
 * process cut off, as its settling would have: under the same setting, with
 * the app in front only for a scheduled run, and not on this computer for a
 * turn a phone's draft started. Its title is the list's, since the run that
 * could be asked has ended.
 */
export async function notifyTurnsCutOff({
  canRevealChat,
  chats,
  revealChat,
}: {
  canRevealChat: () => boolean;
  chats: readonly ChatAtWork[];
  revealChat: (id: ChatId) => void;
}) {
  const shown = chats.flatMap(({ id, title }) =>
    turnsFromPhone.delete(id)
      ? []
      : [{ id, scheduled: isScheduledRunUnderWay(id), title }],
  );
  if (
    shown.length === 0 ||
    !canShowAgentCompletionNotification({ canRevealChat, inFront: false })
  ) {
    return;
  }
  const inFront = await isAppInFront();
  for (const { id, scheduled, title } of shown) {
    if (
      !canShowAgentCompletionNotification({
        canRevealChat,
        inFront: inFront && !scheduled,
      })
    ) {
      continue;
    }
    presentNotification({
      body: CUT_OFF_BODY,
      chat: { id, overApp: inFront, run: scheduled },
      onClick: () => {
        revealChat(id);
      },
      sound: "ask",
      title,
    });
  }
}

/**
 * Whether what another computer's chat tells the person is for this one to
 * show: they are using it, its setting asks for that kind, and the notice
 * was written since the app started. One that comes when they are not using
 * it is left alone, since the computer that wrote it tells their phone.
 */
function isNoticeForHere({
  at,
  isInUse,
  kind,
  mode,
  startedAt,
}: {
  at: number;
  isInUse: boolean;
  kind: OtherComputersNotice["kind"];
  mode: AgentCompletionNotificationMode;
  startedAt: number;
}): boolean {
  return (
    isInUse && at >= startedAt && !(mode === "needs-you" && kind === "done")
  );
}

export function shouldShowAgentCompletionNotification({
  canRevealChat,
  isAppWindowFocused,
  isSupported,
  mode,
}: {
  canRevealChat: boolean;
  isAppWindowFocused: boolean;
  isSupported: boolean;
  mode: AgentCompletionNotificationMode;
}) {
  if (mode === "never") {
    return false;
  }
  if (!isSupported || !canRevealChat) {
    return false;
  }
  return mode === "always" || !isAppWindowFocused;
}

// Shows a native notification on demand, bypassing focus/mode gating, so the
// user can verify delivery. Whether it actually appears depends on the OS
// notification permission, which Electron cannot query.
export function showAgentCompletionTestNotification() {
  if (!Notification.isSupported()) {
    return { supported: false };
  }
  presentNotification({
    body: "You'll see a notification like this when a task finishes.",
    sound: "done",
    title: "Notifications are on",
  });
  return { supported: true };
}

export function startAgentCompletionNotifications({
  canRevealChat,
  deviceId,
  onFinished,
  revealChat,
  whenOtherDevice,
  whenPhone,
}: {
  /** Whether a click can bring the chat up: a window to bring forward, or one it opens. */
  canRevealChat: () => boolean;
  /** This computer, which its notices to the person's other devices are filed under. */
  deviceId: DeviceId;
  /** Hears each chat that came to rest without anyone stopping it. */
  onFinished: () => void;
  /**
   * What a click on a notification does. Supplied by the caller: which window
   * a chat is shown in is the app's business, and reaching the modules that
   * answer that from here would pull every window's machinery in behind them.
   */
  revealChat: (id: ChatId) => void;
  /** Answers true once a phone or a second computer uses the open workspace. */
  whenOtherDevice: () => Promise<boolean>;
  /** Answers true once a phone has used the open workspace. */
  whenPhone: () => Promise<boolean>;
}) {
  /**
   * The cards a notification offered or told of, so no card is put to the
   * person twice: once a task's card has its own notification, the chat's
   * settling tells of its reply alone.
   */
  const offered = new Set<string>();

  let hasPhone = false;
  void whenPhone().then((found) => {
    hasPhone = found;
  });
  let hasOtherDevice = false;
  void whenOtherDevice().then((found) => {
    hasOtherDevice = found;
    if (found) {
      dropOldNotices();
    }
  });
  const phoneLog = logger.scope("phoneNotices");
  const phone = createPhoneNotices({
    device: deviceId,
    hasOtherDevice: () => hasOtherDevice,
    hasPhone: () => hasPhone,
    log: (line) => {
      phoneLog.info(line);
    },
    remove: async (name) => {
      const answer = await deleteNotice(name);
      if ("error" in answer) {
        phoneLog.warn(`Could not take a notice back: ${answer.error}`);
      }
    },
    save: async (name, fields) => {
      const answer = await saveNotice(name, fields);
      if ("error" in answer) {
        phoneLog.warn(`Could not save a notice: ${answer.error}`);
      }
      return !("unavailable" in answer);
    },
    showElsewhere: async (notice, { scheduled }) => {
      try {
        await writeDeviceNotice({
          device: deviceId,
          devicesDir: mainDevicesFolder().devicesDir,
          notice: {
            ...notice,
            at: Date.now(),
            ...(scheduled && { scheduled }),
          },
        });
        setTimeout(dropOldNotices, NOTICE_FRESH_MS).unref();
      } catch (error) {
        phoneLog.warn("Could not give a notice to another computer", error);
      }
    },
    standingOf: async (id, question) => ({
      open:
        question !== undefined &&
        cardsAtRest(await asksOf(id)).some(
          (ask) => ask.id === question && cardNotice(ask) !== undefined,
        ),
      unread: (await chatOf(id))?.unread === true,
    }),
    whereabouts: async () => ({
      idleSeconds: powerMonitor.getSystemIdleTime(),
      inUseElsewhere: await hostClient().workspace.devices.inUseElsewhere(),
      locked: powerMonitor.getSystemIdleState(1) === "locked",
    }),
  });
  /** The cards their other devices were told of, as `offered` is for this computer. */
  const toldAway = new Set<string>();

  /** Takes the notices another computer no longer shows out of this one's file. */
  function dropOldNotices() {
    dropOldDeviceNotices({
      device: deviceId,
      devicesDir: mainDevicesFolder().devicesDir,
    }).catch((error: unknown) => {
      phoneLog.warn("Could not take old notices out of the file", error);
    });
  }

  /**
   * Tells the person a chat came to rest with what its last turn said. A
   * reply while anything of the chat's still moved never gets here (the line
   * said before a hand-off, a task sent back), and nor does a task's own end:
   * the chat settling is when the reply is news, even with a card waiting on
   * the user beside it. A card it waits on is told by its line, whether or
   * not the turn said anything, and a folder card gets Allow and Don’t allow.
   */
  async function showNotification(settle: {
    askedByPhone: boolean;
    by?: Parameters<typeof settleIsNews>[0]["by"];
    id: ChatId;
    sessionId: StoreId.Session;
  }) {
    const { askedByPhone, id, sessionId } = settle;
    const fromPhone = turnsFromPhone.delete(id);
    if (!settleIsNews(settle)) {
      return;
    }
    // Asked before any read: the scheduler finishes the run once it has
    // checked how it went. A run notifies with the app in front too.
    const scheduled = isScheduledRunUnderWay(id);
    // Whether the app is in front is asked last, once the reads below are
    // done: on Windows the answer costs a process start.
    const mayShow = canShowAgentCompletionNotification({
      canRevealChat,
      inFront: false,
    });
    if (!mayShow && !hasOtherDevice) {
      return;
    }

    let body: string | undefined;
    try {
      body = await hostClient().internal.chats.latestTurnText({
        chatId: id,
        sessionId,
      });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read agent response for notification", error);
    }
    const asks = cardsAtRest(await asksOf(id));
    const forAway = hasOtherDevice
      ? phoneNotice({ asks, body, told: toldAway })
      : undefined;
    if (forAway) {
      if (forAway.askId !== undefined) {
        toldAway.add(forAway.askId);
      }
      void phone.offer(
        {
          body: forAway.body,
          chat: id,
          kind: forAway.kind,
          title: (await chatOf(id))?.title ?? "Task complete",
        },
        {
          fromPhone: askedByPhone || fromPhone,
          scheduled,
          ...(forAway.askId === undefined ? {} : { question: forAway.askId }),
        },
      );
    }
    if (!mayShow) {
      return;
    }
    if (fromPhone && cardToAnswer(asks) === undefined) {
      return;
    }
    const settled = settledNotice({
      asks,
      body,
      offered,
      platform: process.platform,
    });
    const onlyNeedsYou =
      getWorkspacePreferences().get("agentCompletionNotifications") ===
      "needs-you";
    if (settled === undefined && !onlyNeedsYou) {
      return;
    }
    const chat = await chatOf(id);
    const notice = onlyNeedsYou
      ? needsYouNotice({ notice: settled, status: chat?.status })
      : settled;
    if (notice === undefined) {
      return;
    }
    const { card } = notice;

    const inFront = await isAppInFront();
    if (
      !canShowAgentCompletionNotification({
        canRevealChat,
        inFront: inFront && !scheduled,
      })
    ) {
      return;
    }

    if (card) {
      offered.add(card.id);
    }
    presentNotification({
      ...(card?.buttons && {
        actions: folderActions({ askId: card.id, id }),
      }),
      body: notice.body,
      chat: { id, overApp: inFront, run: scheduled },
      onClick: () => {
        revealChat(id);
      },
      sound: cardToAnswer(asks) ? "ask" : "done",
      ...(notice.subtitle !== undefined && { subtitle: notice.subtitle }),
      title: chat?.title ?? "Task complete",
    });
  }

  /**
   * Tells the person of a card one of a chat's tasks put up while the chat
   * still works, which its settling would not tell of until every other task
   * is done: the card's line, with Allow and Don’t allow on a folder card.
   */
  async function showCardNotification({
    askId,
    id,
  }: {
    askId: string;
    id: ChatId;
  }) {
    const tellAway = hasOtherDevice && !toldAway.has(askId);
    const mayShow =
      !offered.has(askId) &&
      canShowAgentCompletionNotification({
        canRevealChat,
        inFront: false,
      });
    if (!mayShow && !tellAway) {
      return;
    }
    const ask = (await asksOf(id)).find((one) => one.id === askId);
    const notice = ask && cardNotice(ask);
    if (!notice) {
      return;
    }
    const chat = await chatOf(id);
    if (tellAway) {
      toldAway.add(askId);
      void phone.offer(
        {
          body: notice.line,
          chat: id,
          kind: "needs-you",
          title: chat?.title ?? "Task complete",
        },
        { fromPhone: turnsFromPhone.has(id), question: askId },
      );
    }
    if (!mayShow) {
      return;
    }

    const inFront = await isAppInFront();
    if (
      offered.has(askId) ||
      !canShowAgentCompletionNotification({ canRevealChat, inFront })
    ) {
      return;
    }

    offered.add(askId);
    presentNotification({
      ...(notice.buttons && {
        actions: folderActions({ askId, id }),
      }),
      body: notice.line,
      chat: { id, overApp: inFront },
      onClick: () => {
        revealChat(id);
      },
      sound: "ask",
      title: chat?.title ?? "Task complete",
    });
  }

  /** The cards the chat waits on the person for, oldest first. */
  async function asksOf(id: ChatId): Promise<Ask[]> {
    try {
      return await hostClient().internal.chats.openAsks({ chatId: id });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read the chat's cards for notification", error);
      return [];
    }
  }

  /**
   * A folder card's buttons, each answering it through the route the
   * card's own button takes, so the chat goes on as if it were clicked.
   */
  function folderActions({ askId, id }: { askId: string; id: ChatId }) {
    return {
      labels: FOLDER_BUTTONS.map(({ label }) => label),
      onAction: (index: number) => {
        const button = FOLDER_BUTTONS[index];
        if (!button) {
          return;
        }
        hostClient()
          .workspace.permissions.answer({
            askId,
            decision: button.decision,
            id,
          })
          .catch((error: unknown) => {
            logger
              .scope("agentCompletionNotifications")
              .warn("Failed to answer a card from its notification", error);
          });
      },
    };
  }

  /** The chat as the inbox lists it, for the title its reply is filed under. */
  async function chatOf(id: ChatId): Promise<Chat | undefined> {
    try {
      return await hostClient().workspace.chats.byId({ id });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read the chat for notification", error);
      return undefined;
    }
  }

  const startedAt = Date.now();
  /** The other computers' notices looked at, shown or not. */
  const heard = new Set<string>();

  /**
   * Shows what another computer's chat tells the person while they are
   * using this one (`isNoticeForHere`), as a chat of its own would be shown.
   */
  async function showOtherComputersNotice({
    at,
    body,
    chat,
    device,
    kind,
    scheduled = false,
    title,
  }: OtherComputersNotice) {
    const key = `${device} ${at} ${chat}`;
    if (heard.has(key)) {
      return;
    }
    heard.add(key);
    if (
      !isNoticeForHere({
        at,
        isInUse:
          powerMonitor.getSystemIdleState(AWAY_AFTER_SECONDS) === "active",
        kind,
        mode: getWorkspacePreferences().get("agentCompletionNotifications"),
        startedAt,
      })
    ) {
      return;
    }
    phoneLog.info(`${kind} notice of another computer's chat came here`);
    const inFront = await isAppInFront();
    if (
      !canShowAgentCompletionNotification({
        canRevealChat,
        inFront: inFront && !scheduled,
      })
    ) {
      return;
    }
    presentNotification({
      body,
      chat: { id: chat, overApp: inFront, run: scheduled },
      onClick: () => {
        revealChat(chat);
      },
      sound: kind === "done" ? "done" : "ask",
      title,
    });
  }

  followHost(
    (host, signal) => host.workspace.devices.notices(undefined, { signal }),
    {
      each: async (notices) => {
        for (const notice of notices) {
          await showOtherComputersNotice(notice);
        }
      },
      what: "the notices of the person's other computers",
    },
  );
  followHost(
    (host, signal) =>
      host.internal.events.chatSettles(
        { maxBuffered: MAX_BUFFERED_COMPLETION_EVENTS },
        { signal },
      ),
    {
      each: async (event) => {
        if (event.by === undefined) {
          onFinished();
        }
        await showNotification(event);
      },
      what: "the chats that settle",
    },
  );
  followHost(
    (host, signal) => host.internal.events.taskAskOpens(undefined, { signal }),
    {
      each: showCardNotification,
      what: "the cards tasks put up",
    },
  );
  const atWork = createChatsAtWork();
  followHost(
    (host, signal) => host.internal.chats.atWork(undefined, { signal }),
    {
      each: (chats) => {
        atWork.note(chats);
      },
      what: "the chats at work, for the turns a crash cuts off",
    },
  );
  // Heard before the scheduler forgets the runs the end cut off
  // (`startSchedules` starts after this).
  onHostEnd((end) => {
    void notifyTurnsCutOff({
      canRevealChat,
      chats: atWork.ended(end),
      revealChat,
    });
  });
  app.on("browser-window-focus", (_event, window) => {
    chatNotifications.windowFocused(window);
  });
  app.on("browser-window-created", (_event, window) => {
    window.once("closed", () => {
      chatNotifications.windowClosed(window);
    });
  });
}

/**
 * Tells the person a chat's scheduled run stopped short of what its schedule
 * is for, after nudging it on didn't help.
 */
export async function notifyRunStalled({
  id,
  revealChat,
}: {
  id: ChatId;
  revealChat: (id: ChatId) => void;
}) {
  const inFront = await isAppInFront();
  if (
    !canShowAgentCompletionNotification({ canRevealChat: () => true, inFront })
  ) {
    return;
  }
  const title = await hostClient()
    .internal.chats.chatTitle({ chatId: id })
    .catch(() => undefined);
  presentNotification({
    body: "Scheduled run stopped before it finished",
    chat: { id, overApp: inFront, run: true },
    onClick: () => {
      revealChat(id);
    },
    sound: "ask",
    title: title ?? "Scheduled chat",
  });
}

function canShowAgentCompletionNotification({
  canRevealChat,
  inFront,
}: {
  canRevealChat: () => boolean;
  inFront: boolean;
}) {
  // An instance an agent boots off screen (`studio-drive boot` without
  // `--visible`) is never in front, so it would notify on every reply, and its
  // first one puts macOS's prompt up for that run's own bundle identifier.
  if (
    !app.isPackaged &&
    process.env.STUDIO_DRIVE_PURPOSE &&
    process.env.STUDIO_DRIVE_VISIBLE !== "1"
  ) {
    return false;
  }
  return shouldShowAgentCompletionNotification({
    canRevealChat: canRevealChat(),
    isAppWindowFocused: inFront,
    isSupported: Notification.isSupported(),
    mode: getWorkspacePreferences().get("agentCompletionNotifications"),
  });
}

function presentNotification({
  actions,
  body,
  chat,
  onClick,
  sound,
  subtitle,
  title,
}: {
  /** Buttons, and what pressing the one at an index does. */
  actions?: { labels: string[]; onAction: (index: number) => void };
  body: string | undefined;
  /**
   * The chat it is about, whether the app was in front as it went up, and
   * whether it is about a scheduled run, which takes the place of the chat's
   * earlier run's (`createChatNotifications`).
   */
  chat?: { id: ChatId; overApp: boolean; run?: boolean };
  onClick?: () => void;
  /** Which sound a Mac plays; other systems play their own. */
  sound: keyof typeof NOTIFICATION_SOUNDS;
  subtitle?: string;
  title: string;
}) {
  const notification = new Notification({
    ...(actions && {
      actions: actions.labels.map((text) => ({ text, type: "button" })),
    }),
    body,
    // The system stacks a chat's notifications together.
    ...(chat && { groupId: chat.id }),
    sound: NOTIFICATION_SOUNDS[sound],
    ...(subtitle !== undefined && { subtitle }),
    title,
  });
  liveNotifications.add(notification);
  const forget = chat
    ? chatNotifications.add(chat.id, {
        close: () => {
          notification.close();
        },
        overApp: chat.overApp,
        ...(chat.run === true && { run: true }),
      })
    : undefined;
  notification.once("click", () => {
    liveNotifications.delete(notification);
    forget?.();
    onClick?.();
  });
  if (actions) {
    notification.once("action", ({ actionIndex }) => {
      liveNotifications.delete(notification);
      forget?.();
      actions.onAction(actionIndex);
    });
  }
  notification.on("close", ({ reason }) => {
    // Windows moves one that timed out into its notification center, where
    // it can still be clicked and still be taken away.
    if (reason === "timedOut") {
      return;
    }
    liveNotifications.delete(notification);
    forget?.();
  });
  notification.show();
}
