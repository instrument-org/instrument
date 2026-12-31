import { awayLine } from "@/shared/computer-away";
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
  connectAppsTitle,
  notificationLine,
  type RunRefusal,
  settleIsNews,
} from "@instrument-org/workspace/chats";
import {
  type DeviceId,
  dropOldDeviceNotices,
  NOTICE_FRESH_MS,
  writeDeviceNotice,
} from "@instrument-org/workspace/device";
import {
  askTargetName,
  isInPasswordsPlace,
  siteOf,
} from "@instrument-org/workspace/permissions";
import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/schemas";
import {
  type AgentNews,
  type HostClient,
} from "@instrument-org/workspace/workspace-host-protocol";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import { isAppInFront } from "@/electron-main/windows/app-in-front";
import {
  SEND_KEYS_TITLE,
  sendKeyTitle,
} from "@instrument-org/shared/key-address-copy";
import { app, type BrowserWindow, Notification, powerMonitor } from "electron";
import { fork } from "radashi";

import { type KeptNotification } from "../stores/workspace/state";
import { chatNotifications, isChatInFront } from "./chat-in-front";
import { type KnownFacts } from "./agent-facts";
import { type AgentReader } from "./follow-agent";
import { followHost } from "./follow-host";
import { noteNotificationUp, putNotificationsBack } from "./kept-notifications";
import { hostClient, hostClientNow } from "./workspace-host-client";
import { type HostRunEnd } from "./workspace-host-runs";
import { deleteNotice, saveNotice } from "./mac-native";
import { AWAY_AFTER_SECONDS, createPhoneNotices } from "./phone-notices";

// Keep notifications reachable until dismissed or clicked so their event
// handlers stay alive.
const liveNotifications = new Set<Notification>();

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
 * Chats whose running turn a phone's draft started, until the chat settles
 * or the run of the workspace's host process ends.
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
  const connects = apps.filter(({ hosts }) => hosts === undefined);
  const [only] = apps;
  if (connects.length === 0 && only?.hosts !== undefined) {
    return apps.length === 1
      ? sendKeyTitle({ app: only.name, hosts: only.hosts })
      : SEND_KEYS_TITLE;
  }
  return connectAppsTitle(connects);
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
 * gets its buttons, or else under the question the reply asks in its words. The card's line alone for a turn that said nothing, and
 * nothing at all for one that also left no such card (a task steered, a
 * note read): that is not a reply, and the person was not waiting on it.
 */
export function settledNotice({
  asks,
  body,
  offered,
  platform,
  question,
}: {
  asks: readonly Ask[];
  /** The turn's last words. */
  body: string | undefined;
  offered: ReadonlySet<string>;
  platform: NodeJS.Platform;
  /** What the reply waits on the person for, with no card (`internal.chats.replyQuestion`). */
  question?: string;
}):
  | {
      asksInWords?: true;
      body: string;
      card?: { buttons: boolean; id: string };
      subtitle?: string;
    }
  | undefined {
  const ask = cardToAnswer(asks);
  const notice = ask && !offered.has(ask.id) ? cardNotice(ask) : undefined;
  if (!ask || !notice) {
    if (body === undefined || question === undefined) {
      return body === undefined ? undefined : { body };
    }
    return platform === "darwin"
      ? { asksInWords: true, body, subtitle: question }
      : { asksInWords: true, body: `${question}\n${body}` };
  }
  const card = { buttons: notice.buttons, id: ask.id };
  // macOS puts the card's line over the reply; elsewhere it is the body.
  return platform === "darwin" && body !== undefined
    ? { body, card, subtitle: notice.line }
    : { body: notice.line, card };
}

/**
 * What the person's phone, or the computer they are using, is told of a
 * settled chat: the line of a card it waits on that neither was told of, or
 * else its reply, under what the reply asks them where it does. Nothing for a
 * turn that said nothing and left no such card.
 */
export function phoneNotice({
  asks,
  body,
  question,
  told,
}: {
  asks: readonly Ask[];
  /** The turn's last words. */
  body: string | undefined;
  /** What the reply waits on the person for, with no card. */
  question?: string;
  told: ReadonlySet<string>;
}): { askId?: string; body: string; kind: "done" | "needs-you" } | undefined {
  const ask = cardToAnswer(asks);
  const line = ask && !told.has(ask.id) ? cardNotice(ask)?.line : undefined;
  if (ask && line !== undefined) {
    return { askId: ask.id, body: line, kind: "needs-you" };
  }
  if (body === undefined) {
    return undefined;
  }
  return question === undefined
    ? { body, kind: "done" }
    : { body: `${question}\n${body}`, kind: "needs-you" };
}

/**
 * Whether the setting has the person told of a chat that finished and needs
 * nothing of them. A scheduled run says whether it has news: one with none is
 * told of only under `always`, and one with some even where only chats that
 * need them are.
 */
export function tellsOfFinished(
  mode: AgentCompletionNotificationMode,
  hasNews: boolean | undefined,
): boolean {
  switch (mode) {
    case "always": {
      return true;
    }
    case "needs-you": {
      return hasNews === true;
    }
    case "never": {
      return false;
    }
    case "unfocused": {
      return hasNews !== false;
    }
  }
}

/**
 * What the notification says when only chats that need the person are told
 * of (`needs-you`): what it says otherwise where that tells of a card or of a
 * question the reply asks in its words, or that the chat's turn broke off, which may have left no words. None for a chat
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
  if (notice?.card || notice?.asksInWords) {
    return notice;
  }
  return status === "failed" || status === "limited"
    ? { body: "Stopped before it finished" }
    : undefined;
}

/** The title of a notification whose chat's own could not be read. */
function fallbackTitle(needsPerson: boolean): string {
  return needsPerson ? "A chat needs you" : "Chat finished";
}

/**
 * What a chat's notification says once a crash of the workspace's host
 * process cut its turn off: the chat's own line for that end.
 */
const CUT_OFF_BODY = `Interrupted when ${APP_NAME} ran into a problem`;

/**
 * Tells the person of each chat whose turn a crash of the workspace's host
 * process cut off, as its settling would have: under the same setting, with
 * the app in front only for a scheduled run.
 */
async function notifyTurnsCutOff({
  canRevealChat,
  revealChat,
  turns,
}: {
  canRevealChat: () => boolean;
  revealChat: (id: ChatId) => void;
  turns: readonly { id: ChatId; scheduled: boolean; title: string }[];
}) {
  if (
    turns.length === 0 ||
    !canShowAgentCompletionNotification({ canRevealChat, inFront: false })
  ) {
    return;
  }
  const inFront = await isAppInFront();
  for (const { id, scheduled, title } of turns) {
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
  hasNews,
  isInUse,
  kind,
  mode,
  startedAt,
}: {
  at: number;
  hasNews?: boolean;
  isInUse: boolean;
  kind: OtherComputersNotice["kind"];
  mode: AgentCompletionNotificationMode;
  startedAt: number;
}): boolean {
  return (
    isInUse &&
    at >= startedAt &&
    (kind === "needs-you" || tellsOfFinished(mode, hasNews))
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
    body: "You'll see a notification like this when a chat finishes.",
    sound: "done",
    title: "Notifications are on",
  });
  return { supported: true };
}

/**
 * Starts the notifications of what the workspace's chats come to, and
 * answers the reader that shows them. What the person's other computers'
 * chats say is followed here, on a stream of its own.
 */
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
}): AgentReader {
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
      // For those the last run of the app left still fresh, whose own drop
      // ended with it.
      setTimeout(dropOldNotices, NOTICE_FRESH_MS).unref();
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
    showElsewhere: async (notice, { hasNews, scheduled }) => {
      try {
        await writeDeviceNotice({
          device: deviceId,
          devicesDir: mainDevicesFolder().devicesDir,
          notice: {
            ...notice,
            at: Date.now(),
            ...(hasNews === undefined ? {} : { hasNews }),
            ...(scheduled && { scheduled }),
          },
        });
        setTimeout(dropOldNotices, NOTICE_FRESH_MS).unref();
        return true;
      } catch (error) {
        phoneLog.warn("Could not give a notice to another computer", error);
        return false;
      }
    },
    standingOf: async (id, { cutOff, question }) => {
      const { internal, workspace } = hostClient();
      try {
        const [asks, chat] = await Promise.all([
          question === undefined ? [] : internal.chats.openAsks({ chatId: id }),
          workspace.chats.byId({ id }),
        ]);
        // No settling marks a chat whose turn was cut off unread, so that
        // stands until the chat goes on.
        if (cutOff) {
          const stands = chat?.working === false;
          return { open: stands, unread: stands };
        }
        return {
          open:
            question === undefined ||
            cardsAtRest(asks).some(
              (ask) => ask.id === question && cardNotice(ask) !== undefined,
            ),
          unread: chat?.unread === true,
        };
      } catch (error) {
        phoneLog.warn("Could not read a chat for its notice", error);
        return undefined;
      }
    },
    whereabouts: async () => {
      const { devices } = hostClient().workspace;
      const [inUseElsewhere, phoneInUse] = await Promise.all([
        devices.inUseElsewhere(),
        devices.phoneInUse(),
      ]);
      return {
        idleSeconds: powerMonitor.getSystemIdleTime(),
        inUseElsewhere,
        locked: powerMonitor.getSystemIdleState(1) === "locked",
        phoneInUse,
      };
    },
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
   * A scheduled run is told of once its check has said whether it has news,
   * and one that stopped short only as it ends (`notifyRunStopped`).
   */
  async function showNotification({
    askedByPhone,
    chatId: id,
    fromPhone,
    lastWords: body,
    scheduledRun: scheduled,
    status,
    title,
    ...settle
  }: Extract<AgentNews, { type: "chatSettled" }> & {
    /** Whether a phone's draft started its turn, which this computer sent. */
    fromPhone: boolean;
  }) {
    // Whether the app is in front is asked last: on Windows the answer costs
    // a process start. A scheduled run notifies with the app in front too.
    const mayShow = canShowAgentCompletionNotification({
      canRevealChat,
      inFront: false,
    });
    if (!mayShow && !hasOtherDevice) {
      return;
    }

    const asks = cardsAtRest(settle.asks);
    const wasInFront = isChatInFront(id);
    const stoppedBefore = runsStopped.get(id);
    const {
      hasNews,
      question,
      stoppedShort,
    }: Awaited<ReturnType<typeof runNewsOf>> = scheduled
      ? await runNewsOf(id)
      : { question: await questionOf(id) };
    // The check nudges the run on, or ended it, which they are told of as it does.
    if (stoppedShort || runsStopped.get(id) !== stoppedBefore) {
      return;
    }
    const forAway = hasOtherDevice
      ? phoneNotice({
          asks,
          body,
          ...(question !== undefined && { question }),
          told: toldAway,
        })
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
          title: title ?? fallbackTitle(forAway.kind === "needs-you"),
        },
        {
          fromPhone: askedByPhone || fromPhone,
          ...(hasNews !== undefined && { hasNews }),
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
    // They came to the chat while its reply was checked.
    if (!wasInFront && isChatInFront(id)) {
      return;
    }
    const settled = settledNotice({
      asks,
      body,
      offered,
      platform: process.platform,
      ...(question !== undefined && { question }),
    });
    const mode = getWorkspacePreferences().get("agentCompletionNotifications");
    const notice =
      settled !== undefined && tellsOfFinished(mode, hasNews)
        ? settled
        : hasNews === false || mode === "needs-you"
          ? needsYouNotice({ notice: settled, status })
          : undefined;
    if (notice === undefined) {
      return;
    }
    const { card } = notice;
    const needsPerson =
      cardToAnswer(asks) !== undefined ||
      notice.asksInWords === true ||
      status === "failed" ||
      status === "limited";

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
    // A new chat is often named while its reply is checked, so the title is
    // read as the notification goes up.
    const titleNow = (await titleOf(id)) ?? title ?? fallbackTitle(needsPerson);
    presentNotification({
      ...(card?.buttons && {
        actions: folderActions({ askId: card.id, id }),
      }),
      body: notice.body,
      chat: {
        ...(card && { askId: card.id }),
        ...(hasNews !== undefined && { hasNews }),
        id,
        overApp: inFront,
        run: scheduled,
      },
      onClick: () => {
        revealChat(id);
      },
      sound: cardToAnswer(asks) || notice.asksInWords ? "ask" : "done",
      ...(notice.subtitle !== undefined && { subtitle: notice.subtitle }),
      title: titleNow,
    });
  }

  /**
   * Tells the person of a card one of a chat's tasks put up while the chat
   * still works, which its settling would not tell of until every other task
   * is done: the card's line, with Allow and Don’t allow on a folder card.
   */
  async function showCardNotification({
    ask,
    chatId: id,
    title = fallbackTitle(true),
  }: Extract<AgentNews, { type: "taskAsked" }>) {
    const askId = ask.id;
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
    const notice = cardNotice(ask);
    if (!notice) {
      return;
    }
    if (tellAway) {
      toldAway.add(askId);
      void phone.offer(
        {
          body: notice.line,
          chat: id,
          kind: "needs-you",
          title,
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
      chat: { askId, id, overApp: inFront },
      onClick: () => {
        revealChat(id);
      },
      sound: "ask",
      title,
    });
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

  /** What the chat's reply asks in its words and waits for; none when that can't be told. */
  async function questionOf(chatId: ChatId): Promise<string | undefined> {
    try {
      return await hostClient().internal.chats.replyQuestion({ chatId });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read what the reply asks for notification", error);
      return undefined;
    }
  }

  /** Whether the chat's scheduled run has news, what its reply asks, and whether it stopped short; news where that can't be told. */
  async function runNewsOf(
    chatId: ChatId,
  ): Promise<{ hasNews?: boolean; question?: string; stoppedShort?: true }> {
    try {
      return await hostClient().internal.schedules.runNews({ chatId });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read what a scheduled run has for the person", error);
      return { hasNews: true };
    }
  }

  /** The chat's title as it is now, or undefined where no run of the host answers. */
  async function titleOf(chatId: ChatId): Promise<string | undefined> {
    try {
      return await hostClientNow().internal.chats.chatTitle({ chatId });
    } catch {
      return undefined;
    }
  }

  /**
   * Whether the person still has a notification the last quit kept to hear
   * of, under the setting as it is now: the card it told of is still open,
   * or its chat is still unread. Not one of a chat that is gone.
   */
  async function stillStands(one: KeptNotification) {
    if (
      !canShowAgentCompletionNotification({ canRevealChat, inFront: false })
    ) {
      return false;
    }
    const host = hostClient();
    const id = ChatIdSchema.parse(one.chat);
    const chat = await host.workspace.chats.byId({ id });
    if (!chat) {
      return false;
    }
    if (one.askId !== undefined) {
      const asks = await host.internal.chats.openAsks({ chatId: id });
      return cardsAtRest(asks).some(
        (ask) => ask.id === one.askId && cardNotice(ask) !== undefined,
      );
    }
    const onlyNeedsYou =
      getWorkspacePreferences().get("agentCompletionNotifications") ===
      "needs-you";
    return (
      chat.unread &&
      (!onlyNeedsYou ||
        one.needsYou ||
        chat.status === "failed" ||
        chat.status === "limited")
    );
  }

  /** Puts back the notifications the last quit kept, quietly, as live ones. */
  function putKeptBack() {
    void putNotificationsBack({
      show: (one) => {
        const chat = ChatIdSchema.parse(one.chat);
        const noteGone = noteNotificationUp(one, {
          click: () => {
            noteGone();
            forget();
            revealChat(chat);
          },
        });
        const forget = chatNotifications.add(chat, {
          close: () => {
            noteGone();
            Notification.remove(one.id);
          },
          overApp: false,
          run: one.run,
        });
      },
      stands: stillStands,
    });
  }

  /** When the workspace's host process last ended, in epoch ms. */
  let hostEndedAt = 0;
  /**
   * When the last end of the host process that cut off a turn of each chat
   * was, for the ones told of then, or not to be told of. What a later run
   * finds cut off from before that end is no news, a message still unanswered
   * behind the reply it cut off included.
   */
  const cutOffDealtWith = new Map<ChatId, number>();
  /** The same of the person's phone, which is told of the turns it started or asked for. */
  const cutOffDealtWithOnPhone = new Map<ChatId, number>();
  /** Chats whose turn a phone's draft was starting as a crash came, which the workspace had not said were at work. */
  const unheardFromPhone = new Set<ChatId>();

  /** Tells the person's phone that a crash of the host process cut a chat's turn off. */
  function tellPhoneCutOff({
    id,
    scheduled,
    title,
  }: {
    id: ChatId;
    scheduled: boolean;
    title: string;
  }) {
    void phone.offer(
      { body: CUT_OFF_BODY, chat: id, kind: "needs-you", title },
      { cutOff: true, fromPhone: true, scheduled },
    );
  }

  /**
   * Tells of the chats the workspace last said were at work, at once, since
   * the next run may be long in coming, after an end that cut them off: on
   * the phone alone for one that a phone's draft had at work.
   */
  function hostEnded(
    { atWork, schedules }: KnownFacts,
    { cutOff }: HostRunEnd,
  ) {
    hostEndedAt = Date.now();
    const turns = atWork.chats.map(({ id, title }) => ({
      id,
      scheduled: schedules.underWay.some(({ chatId }) => chatId === id),
      title,
    }));
    const atWorkIds = new Set(turns.map(({ id }) => id));
    for (const id of new Set([...atWorkIds, ...turnsFromPhone])) {
      if (cutOff && !atWorkIds.has(id)) {
        // Told of once the next run finds it, by its title.
        unheardFromPhone.add(id);
        continue;
      }
      cutOffDealtWith.set(id, hostEndedAt);
      if (!cutOff || turnsFromPhone.has(id)) {
        cutOffDealtWithOnPhone.set(id, hostEndedAt);
      }
    }
    if (cutOff) {
      const [fromPhone, fromHere] = fork(turns, ({ id }) =>
        turnsFromPhone.has(id),
      );
      for (const turn of fromPhone) {
        tellPhoneCutOff(turn);
      }
      void notifyTurnsCutOff({ canRevealChat, revealChat, turns: fromHere });
    }
    turnsFromPhone.clear();
  }

  /**
   * Tells of a turn a run found cut off that the workspace had not said was
   * at work: the end came between its message and the facts. The phone hears
   * then too of one it asked this computer for, which only the run that
   * found it could say.
   */
  async function notifyFoundCutOff({
    askedByPhone,
    at,
    chatId: id,
    scheduledRun: scheduled,
    title,
  }: Extract<AgentNews, { type: "turnCutOff" }>) {
    const isDraftFromPhone = unheardFromPhone.delete(id);
    if (
      (askedByPhone || isDraftFromPhone) &&
      at.getTime() > (cutOffDealtWithOnPhone.get(id) ?? 0)
    ) {
      cutOffDealtWithOnPhone.set(id, hostEndedAt);
      tellPhoneCutOff({ id, scheduled, title });
    }
    if (at.getTime() <= (cutOffDealtWith.get(id) ?? 0)) {
      return;
    }
    cutOffDealtWith.set(id, hostEndedAt);
    if (isDraftFromPhone) {
      return;
    }
    await notifyTurnsCutOff({
      canRevealChat,
      revealChat,
      turns: [{ id, scheduled, title }],
    });
  }

  /** How many scheduled runs of each chat were told of as they stopped short, which their settling then leaves unsaid. */
  const runsStopped = new Map<ChatId, number>();

  /**
   * Tells the person a chat's scheduled run stopped short of what its
   * schedule is for: nudging it on didn't help, it wrote nothing for too long,
   * the host process ended under it twice, the app closed on it, a turn of it
   * could not start (`notStarted`), or its model request was refused, which it
   * names. It is told with the app in front too, and in place of the words the
   * run's last turn ended on. Where only chats that need the person are told
   * of, a turn that could not start is left to the chat's settling, which
   * tells of it here as of any turn that broke off (`needsYouNotice`), and has
   * no words for their other devices.
   */
  async function notifyRunStopped({
    chatId: id,
    ended,
    refusal,
  }: Extract<AgentNews, { type: "scheduledRunEnded" }>) {
    const mode = getWorkspacePreferences().get("agentCompletionNotifications");
    const isSettlings = ended === "notStarted" && mode === "needs-you";
    if (!isSettlings) {
      runsStopped.set(id, (runsStopped.get(id) ?? 0) + 1);
    }
    const title = (await titleOf(id)) ?? "Scheduled chat";
    const body = refusal
      ? RUN_REFUSED_BODIES[refusal]
      : "Scheduled run stopped before it finished";
    void phone.offer(
      { body, chat: id, kind: "needs-you", title },
      { fromPhone: false, scheduled: true },
    );
    if (
      isSettlings ||
      !canShowAgentCompletionNotification({ canRevealChat, inFront: false })
    ) {
      return;
    }
    presentNotification({
      body,
      chat: { id, overApp: await isAppInFront(), run: true },
      onClick: () => {
        revealChat(id);
      },
      sound: "ask",
      title,
    });
  }

  /** Tells the person the computer that runs a chat's schedule is asleep or closed and missed a run, with the app in front too. */
  async function notifyRunMissed({
    away,
    chatId: id,
    computer,
  }: Extract<AgentNews, { type: "scheduledRunMissed" }>) {
    if (
      !canShowAgentCompletionNotification({ canRevealChat, inFront: false })
    ) {
      return;
    }
    presentNotification({
      body: awayLine({ away, name: computer }),
      chat: { id, overApp: await isAppInFront(), run: true },
      onClick: () => {
        revealChat(id);
      },
      sound: "ask",
      title: `${(await titleOf(id)) ?? "Scheduled chat"} didn’t run`,
    });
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
    hasNews,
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
        ...(hasNews !== undefined && { hasNews }),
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
      chat: {
        ...(hasNews !== undefined && { hasNews }),
        id: chat,
        overApp: inFront,
        run: scheduled,
      },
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
  putKeptBack();
  app.on("did-resign-active", putKeptBack);
  app.on("browser-window-focus", (_event, window) => {
    chatNotifications.windowFocused(window);
  });
  app.on("browser-window-created", (_event, window) => {
    window.once("closed", () => {
      chatNotifications.windowClosed(window);
    });
  });
  return {
    ended: hostEnded,
    news: async (news) => {
      if (news.type === "taskAsked") {
        await showCardNotification(news);
        return;
      }
      if (news.type === "turnCutOff") {
        await notifyFoundCutOff(news);
        return;
      }
      if (news.type === "scheduledRunEnded") {
        if (news.ended !== "waiting") {
          await notifyRunStopped(news);
        }
        return;
      }
      if (news.type === "scheduledRunMissed") {
        await notifyRunMissed(news);
        return;
      }
      if (news.type !== "chatSettled") {
        return;
      }
      const fromPhone = turnsFromPhone.delete(news.chatId);
      unheardFromPhone.delete(news.chatId);
      if (news.by === undefined) {
        onFinished();
      }
      if (settleIsNews(news)) {
        // Not awaited: the check of one chat's reply never holds another's.
        void showNotification({ ...news, fromPhone }).catch(
          (error: unknown) => {
            logger
              .scope("agentCompletionNotifications")
              .error("Failed to notify of a chat that settled", error);
          },
        );
      }
    },
    what: "the notifications of chats",
  };
}

/** What a scheduled run's notification says refused it. */
const RUN_REFUSED_BODIES: Record<RunRefusal, string> = {
  content: "Scheduled run stopped: blocked by the provider’s content rules",
  disk: "Scheduled run stopped: your disk is full",
  payment: "Scheduled run stopped: your payment didn’t go through",
  plan: `Scheduled run stopped: you need an ${APP_NAME} plan`,
  "sign-in":
    "Scheduled run stopped: the model’s sign-in or API key didn’t work",
  "too-long": "Scheduled run stopped: too long for this model",
  unsendable: "Scheduled run stopped: content the model refused",
  usage: "Scheduled run stopped: usage limit reached",
};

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
   * earlier run's (`createChatNotifications`), whether that run has news, and
   * the card it tells of.
   */
  chat?: {
    askId?: string;
    hasNews?: boolean;
    id: ChatId;
    overApp: boolean;
    run?: boolean;
  };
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
  const gone = () => {
    liveNotifications.delete(notification);
    noteGone?.();
    forget?.();
  };
  const click = () => {
    gone();
    onClick?.();
  };
  const action = (index: number) => {
    gone();
    actions?.onAction(index);
  };
  const noteGone = chat
    ? noteNotificationUp(
        {
          askId: chat.askId,
          body,
          chat: chat.id,
          id: notification.id,
          needsYou: sound === "ask" || chat.hasNews === true,
          run: chat.run === true,
          subtitle,
          title,
        },
        { action, click },
      )
    : undefined;
  const forget = chat
    ? chatNotifications.add(chat.id, {
        close: () => {
          notification.close();
        },
        overApp: chat.overApp,
        ...(chat.run === true && { run: true }),
      })
    : undefined;
  notification.once("click", click);
  if (actions) {
    notification.once("action", ({ actionIndex }) => {
      action(actionIndex);
    });
  }
  notification.on("close", ({ reason }) => {
    // Windows moves one that timed out into its notification center, where
    // it can still be clicked and still be taken away.
    if (reason === "timedOut") {
      return;
    }
    gone();
  });
  notification.show();
}
