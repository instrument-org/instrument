import { logger } from "@/electron-main/lib/electron-logger";
import {
  type AgentCompletionNotificationMode,
  getWorkspacePreferences,
} from "@/electron-main/stores/workspace/preferences";
import { shownName, NOTIFICATION_SOUNDS } from "@instrument-org/shared";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import {
  FILES_FENCE,
  MESSAGE_FENCE,
  parseMessage,
  type Ask,
  type StoreId,
  type ChatId,
  type DeviceId,
  type WorkspaceActorRef,
  type WorkspaceConfig,
  askTargetName,
  chatSettles,
  chatTitle,
  isInPasswordsPlace,
  openAsks,
  siteOf,
  taskAskOpens,
  settleIsNews,
  workspaceRouter,
} from "@instrument-org/workspace/electron";
import { call, type InferRouterOutputs } from "@orpc/server";
import { isScheduledRunUnderWay } from "@/electron-main/schedules/runs-under-way";
import { isAppInFront } from "@/electron-main/windows/app-in-front";
import {
  SEND_KEYS_TITLE,
  sendKeyTitle,
} from "@instrument-org/shared/key-address-copy";
import { app, BrowserWindow, Notification, powerMonitor } from "electron";
import { sleep, unique } from "radashi";

import { createChatNotifications } from "./chat-notifications";
import { deleteNotice, saveNotice } from "./mac-native";
import { createPhoneNotices } from "./phone-notices";

const SUBSCRIPTION_RETRY_DELAY_MS = 1000;
const MAX_BUFFERED_COMPLETION_EVENTS = 100;
const MAX_NOTIFICATION_BODY_LENGTH = 200;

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

/** Whether the person has the chat in front of them: on screen in the window that has the keyboard. */
export function isChatInFront(chat: ChatId): boolean {
  return (
    powerMonitor.getSystemIdleState(1) !== "locked" &&
    chatNotifications.isOnScreen(chat, (window) => window.isFocused())
  );
}

type Chat = NonNullable<
  InferRouterOutputs<typeof workspaceRouter>["chats"]["byId"]
>;
type Messages = InferRouterOutputs<typeof workspaceRouter>["message"]["list"];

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
    const line = truncated(notificationText(ask.question));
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
  /** What the reply waits on the person for, with no card (`chats.replyQuestion`). */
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
 * What the person's phone is told of a settled chat: the line of a card it
 * waits on that the phone has not been told of, or else its reply. Nothing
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
  whenPhone,
  workspaceConfig,
  workspaceRef,
}: {
  /** Whether a click can bring the chat up: a window to bring forward, or one it opens. */
  canRevealChat: () => boolean;
  /** This computer, which its notices to a phone are filed under. */
  deviceId: DeviceId;
  /** Hears each chat that came to rest without anyone stopping it. */
  onFinished: () => void;
  /**
   * What a click on a notification does. Supplied by the caller: which window
   * a chat is shown in is the app's business, and reaching the modules that
   * answer that from here would pull every window's machinery in behind them.
   */
  revealChat: (id: ChatId) => void;
  /** Answers true once a phone has used the open workspace. */
  whenPhone: () => Promise<boolean>;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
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
  const phoneLog = logger.scope("phoneNotices");
  const phone = createPhoneNotices({
    device: deviceId,
    isOn: () => hasPhone,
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
    standingOf: async (id, question) => ({
      open:
        question !== undefined &&
        cardsAtRest(await asksOf(id)).some(
          (ask) => ask.id === question && cardNotice(ask) !== undefined,
        ),
      unread:
        (await chatOf({ context: { workspaceConfig, workspaceRef }, id }))
          ?.unread === true,
    }),
    whereabouts: async () => ({
      idleSeconds: powerMonitor.getSystemIdleTime(),
      inUseElsewhere: await call(
        workspaceRouter.devices.inUseElsewhere,
        undefined,
        { context: { workspaceConfig, workspaceRef } },
      ),
      locked: powerMonitor.getSystemIdleState(1) === "locked",
    }),
  });
  /** The cards the phone was told of, as `offered` is for this computer. */
  const toldPhone = new Set<string>();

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
    if (!mayShow && !hasPhone) {
      return;
    }

    const context = { workspaceConfig, workspaceRef };

    let body: string | undefined;
    try {
      const messages = await call(
        workspaceRouter.message.list,
        { id, sessionId },
        { context },
      );
      body = latestTurnText(messages);
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read agent response for notification", error);
    }
    const asks = cardsAtRest(await asksOf(id));
    const forPhone = hasPhone
      ? phoneNotice({ asks, body, told: toldPhone })
      : undefined;
    if (forPhone) {
      if (forPhone.askId !== undefined) {
        toldPhone.add(forPhone.askId);
      }
      void phone.offer(
        {
          body: forPhone.body,
          chat: id,
          kind: forPhone.kind,
          title: (await chatOf({ context, id }))?.title ?? "Task complete",
        },
        {
          fromPhone: askedByPhone || fromPhone,
          ...(forPhone.askId === undefined ? {} : { question: forPhone.askId }),
        },
      );
    }
    if (!mayShow) {
      return;
    }
    if (fromPhone && cardToAnswer(asks) === undefined) {
      return;
    }
    const question = await questionOf({ context, id, sessionId });
    const settled = settledNotice({
      asks,
      body,
      offered,
      platform: process.platform,
      ...(question !== undefined && { question }),
    });
    const onlyNeedsYou =
      getWorkspacePreferences().get("agentCompletionNotifications") ===
      "needs-you";
    if (settled === undefined && !onlyNeedsYou) {
      return;
    }
    const chat = await chatOf({ context, id });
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
        actions: folderActions({ askId: card.id, context, id }),
      }),
      body: notice.body,
      chat: { id, overApp: inFront, run: scheduled },
      onClick: () => {
        revealChat(id);
      },
      sound: cardToAnswer(asks) || notice.asksInWords ? "ask" : "done",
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
    const tellPhone = hasPhone && !toldPhone.has(askId);
    const mayShow =
      !offered.has(askId) &&
      canShowAgentCompletionNotification({
        canRevealChat,
        inFront: false,
      });
    if (!mayShow && !tellPhone) {
      return;
    }
    const ask = (await asksOf(id)).find((one) => one.id === askId);
    const notice = ask && cardNotice(ask);
    if (!notice) {
      return;
    }
    const context = { workspaceConfig, workspaceRef };
    const chat = await chatOf({ context, id });
    if (tellPhone) {
      toldPhone.add(askId);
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
        actions: folderActions({ askId, context, id }),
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
      return await openAsks(id);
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
  function folderActions({
    askId,
    context,
    id,
  }: {
    askId: string;
    context: {
      workspaceConfig: WorkspaceConfig;
      workspaceRef: WorkspaceActorRef;
    };
    id: ChatId;
  }) {
    return {
      labels: FOLDER_BUTTONS.map(({ label }) => label),
      onAction: (index: number) => {
        const button = FOLDER_BUTTONS[index];
        if (!button) {
          return;
        }
        call(
          workspaceRouter.permissions.answer,
          { askId, decision: button.decision, id },
          { context },
        ).catch((error: unknown) => {
          logger
            .scope("agentCompletionNotifications")
            .warn("Failed to answer a card from its notification", error);
        });
      },
    };
  }

  /** What the reply asks in its words and waits for; none when that can't be told. */
  async function questionOf({
    context,
    id,
    sessionId,
  }: {
    context: {
      workspaceConfig: WorkspaceConfig;
      workspaceRef: WorkspaceActorRef;
    };
    id: ChatId;
    sessionId: StoreId.Session;
  }): Promise<string | undefined> {
    try {
      const { question } = await call(
        workspaceRouter.chats.replyQuestion,
        { id, sessionId },
        { context },
      );
      return question ?? undefined;
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read what the reply asks for notification", error);
      return undefined;
    }
  }

  /** The chat as the inbox lists it, for the title its reply is filed under. */
  async function chatOf({
    context,
    id,
  }: {
    context: {
      workspaceConfig: WorkspaceConfig;
      workspaceRef: WorkspaceActorRef;
    };
    id: ChatId;
  }): Promise<Chat | undefined> {
    try {
      return await call(workspaceRouter.chats.byId, { id }, { context });
    } catch (error) {
      logger
        .scope("agentCompletionNotifications")
        .warn("Failed to read the chat for notification", error);
      return undefined;
    }
  }

  async function subscribe() {
    while (true) {
      try {
        for await (const event of chatSettles({
          maxBuffered: MAX_BUFFERED_COMPLETION_EVENTS,
        })) {
          if (event.by === undefined) {
            onFinished();
          }
          // Not awaited: the check of one chat's reply never holds another's.
          void showNotification(event).catch((error: unknown) => {
            logger
              .scope("agentCompletionNotifications")
              .error("Failed to notify of a chat that settled", error);
          });
        }
      } catch (error) {
        logger
          .scope("agentCompletionNotifications")
          .error("Agent completion notification subscription failed", error);
      }

      await sleep(SUBSCRIPTION_RETRY_DELAY_MS);
    }
  }

  async function subscribeToCards() {
    while (true) {
      try {
        for await (const opened of taskAskOpens()) {
          await showCardNotification(opened);
        }
      } catch (error) {
        logger
          .scope("agentCompletionNotifications")
          .error("Card notification subscription failed", error);
      }

      await sleep(SUBSCRIPTION_RETRY_DELAY_MS);
    }
  }

  void subscribe();
  void subscribeToCards();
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
 * The last thing a turn said, from its text parts in order: the last that
 * still reads as something once its fences and Markdown go, so a preamble
 * before the work ("I'll compare the transcripts") gives way to the answer.
 */
export function finalReplyText(texts: string[]): string | undefined {
  const text = texts.map(notificationText).findLast((said) => said.length > 0);

  return text === undefined ? undefined : truncated(text);
}

/** Text cut to the length a notification's body runs to, ending in an ellipsis when cut. */
function truncated(text: string): string {
  return text.length > MAX_NOTIFICATION_BODY_LENGTH
    ? `${text.slice(0, MAX_NOTIFICATION_BODY_LENGTH).trimEnd()}…`
    : text;
}

/**
 * A reply as a notification reads it: a files fence is a list of paths for
 * the app to draw as cards, so it goes; a message fence reads as the message
 * under its headers; and the rest loses its Markdown, since a notification
 * renders none, and its line breaks.
 */
export function notificationText(reply: string): string {
  const words = reply
    .replaceAll(FILES_FENCE, "")
    .replaceAll(MESSAGE_FENCE, (...match: unknown[]) => {
      const groups = match.at(-1) as { body?: string }; // named groups of MESSAGE_FENCE
      return parseMessage(groups.body ?? "").body;
    });
  return stripMarkdown(words).replaceAll(/\s+/g, " ").trim();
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
  const title = await chatTitle(id).catch(() => undefined);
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

/**
 * What a chat's turn ended on: the last words among the assistant messages
 * since the last thing that woke it, since a turn is one message per step and
 * its last step may only act. Nothing when the turn only acted.
 */
function latestTurnText(messages: Messages): string | undefined {
  const turnStart = messages.findLastIndex(
    (message) => message.role === "user",
  );
  return finalReplyText(
    messages
      .slice(turnStart + 1)
      .filter((message) => message.role === "assistant")
      .flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "text" ? [part.text] : [],
        ),
      ),
  );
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
