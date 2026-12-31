import { type AppEvent } from "../lib/apps/changed";
import { type SignInEnd } from "../lib/apps/connection";
import { type ChatDeletion, type RecordChanged } from "../lib/record-changes";
import { type WorkingFiles } from "../lib/working-files";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { type MediaModelReset } from "../schemas/media-model-reset";
import { type StopNotice, type Stopper } from "../schemas/stop-notice";
import { type BrowserTargetId } from "../types";
import { EventPublisherWithDropAlarm } from "./event-publisher-with-drop-alarm";

/**
 * The events a list on screen is read again on when what it is read from
 * changes, by anyone (`changesTo` in `lib/live-changes.ts`).
 */
export type LiveEvent =
  | "app.updated"
  | "dismissal.changed"
  | "memory.changed"
  | "project.changed"
  | "setting.changed"
  | "skill.changed";

export const publisher = new EventPublisherWithDropAlarm<{
  /**
   * The person signed in to Instrument. Published by `accountSignedIn`,
   * which the host app calls when a sign-in lands; the sessions waiting on
   * one are woken with it, `forImage` first of them: the session whose card
   * for an image was pressed to sign in.
   */
  "account.signedIn": {
    forImage: undefined | { chatId: ChatId; sessionId: StoreId.Session };
  };
  /**
   * The user acted on an app outside the conversation: finished a sign-in,
   * saved a key, declined, disconnected. Published only by `appChanged`,
   * which the host app calls from the surfaces it owns; the chat is woken
   * with it.
   */
  "app.event": {
    /** The account the app is signed in as, when it is named. */
    account?: string;
    detail?: string;
    event: AppEvent;
    /** That what was allowed or turned down is the app's saved key going to these further addresses. */
    hosts?: string[];
    /** That macOS refused it, which only the person can change, in System Settings. */
    macosRefused?: true;
    name: string;
    /** For an X app, that what connected or was turned down is the Grok plan its search runs on. */
    plan?: "grok";
    /** For a sign-in of the app's own that did not connect: how it ended, and the site to sign in on instead. */
    signIn?: {
      ended: "failed" | SignInEnd;
      web?: string;
    };
    slug: string;
    /** For a web app, the site the work happens on. */
    web?: string;
  };
  /**
   * An app's folder or connection record changed. Carries no payload because
   * every listener re-reads the list. Published by `appListChanged`, and
   * for a change to the apps store while anything listens (`changesTo`).
   */
  "app.updated": null;
  /**
   * The app directory changed, because a copy our API served was taken in.
   * Carries no payload because every listener re-reads the directory.
   */
  "app.catalogChanged": null;
  /**
   * A background process in this chat appeared, ended, or was removed. Carries
   * no detail because every listener re-reads the list, and deliberately not
   * published per chunk of output: what a viewer needs is whether the process
   * is still there, not what it just printed.
   */
  "backgroundProcesses.changed": {
    id: ChatId;
  };
  /**
   * A session's background process ended without anyone asking it to: it
   * exited, failed, or hit the age cap. What wakes that session when it is
   * no longer working (`lib/chat/job-wake.ts`).
   */
  "backgroundProcess.settled": {
    id: ChatId;
    sessionId: StoreId.Session;
  };
  /**
   * A chat stopped working: its agent, every task filed from it and every
   * wake on its way to it are done. Published by `startChatSettle` once per
   * stretch of work, for whatever treats a chat at rest as news.
   */
  "chat.settled": {
    /** Who stopped the turn that ended last, or the wake that waited to start one, when a stop ended it. */
    by?: Stopper;
    id: ChatId;
    /** The chat's own session. */
    sessionId: StoreId.Session;
  };
  /**
   * This computer put up a new permission card in a chat (`recordAsk`), and
   * whether one of the chat's tasks asked for it rather than its own session.
   */
  "ask.opened": {
    askId: string;
    byTask: boolean;
    id: ChatId;
  };
  /** A step in a chat's deletion (`ChatDeletion`). */
  "chat.deletion": ChatDeletion;
  /**
   * What this computer suggests the chat's person send next came or went, or
   * the setting for it changed (`next-message.ts`). Kept in memory, so no
   * record changes.
   */
  "chat.nextMessage": {
    id: ChatId;
  };
  /**
   * What scheduled chats didn't finish may have changed: one ran or stopped,
   * or a schedule was changed. Carries no payload because every listener
   * reads them again (`unfinishedRuns`).
   */
  "schedule.unfinishedRuns": null;
  /**
   * An agent sent a command to a guest. One per command rather than a
   * start/stop pair: the agent's browser work arrives as separate tool calls
   * seconds apart, so where one stretch of it ends is a question for whoever
   * is displaying it, not one this can answer.
   */
  "browser.agentActivity": {
    /** The guest the command went to: a window tab a chat or one of its tasks holds. */
    targetId: BrowserTargetId;
  };
  /**
   * Something was dismissed, declined or shown, here or on another
   * computer (`lib/dismissals.ts`). Carries no payload because every
   * listener re-reads the store.
   */
  "dismissal.changed": null;
  /**
   * A memory was saved, corrected, or forgotten. Carries no payload because
   * every listener re-reads the folder.
   */
  "memory.changed": null;
  /**
   * Something about one record moved: its transcript, its sessions, its
   * settings or state, its agent, or the record itself is gone. Published
   * where the change is made (the store's write layer, the record writer,
   * the session actor), so a view that re-reads on it
   * hears every change without keeping a list of events. Read through
   * `recordChanges` in `lib/record-changes.ts`.
   */
  "record.changed": RecordChanged;
  /**
   * Sessions of a chat whose newest reply a process of this device's that
   * is gone left unfinished, as a crash does, once the store's open-time
   * sweep has settled them. A clean quit settles its turns itself.
   */
  "sessions.cutOff": {
    /** When the sweep found them so. */
    at: Date;
    /**
     * The turn of the chat's own session, where that is one of them and was
     * under way since the app launched: when it was last seen to go on, and
     * whether it was a scheduled run's.
     */
    chatTurn?: { at: Date; scheduledRun: boolean };
    id: ChatId;
    sessionIds: StoreId.Session[];
  };
  "session.done": {
    id: ChatId;
    /** Present when a stop ended the turn and said whose it was. */
    notice?: StopNotice;
    sessionId: StoreId.Session;
  };
  /**
   * A turn this computer asked another computer to run in the chat ended
   * there, as the records that arrived from it say.
   */
  "turn.endedElsewhere": {
    id: ChatId;
    sessionId: StoreId.Session;
  };
  /**
   * A wake waiting behind another computer's turn of the session started
   * none, since the session was stopped meanwhile.
   */
  "wake.stopped": {
    by: Stopper;
    id: ChatId;
    sessionId: StoreId.Session;
  };
  /**
   * The videos being made for a chat changed: one was asked for, or finished.
   * Carries no detail because every listener re-reads the list.
   */
  "videoJobs.changed": {
    id: ChatId;
  };
  /**
   * The person connected a provider that makes videos. Published by
   * `videoProviderConnected`, as `account.signedIn` is for images.
   */
  "videoProvider.connected": {
    forSession: undefined | { chatId: ChatId; sessionId: StoreId.Session };
  };
  /** A ChatGPT account signed in, out, refreshed, or a sign-in started or ended. */
  "chatgptAccount.changed": null;
  /** A Grok account signed in, out, refreshed or checked, or a sign-in started or ended. */
  "grokAccount.changed": null;
  /**
   * What the person allows on this computer changed (`permissions.json`): a
   * rule in Settings, a card's answer, a reset. Carries no payload because
   * every listener re-reads the settings.
   */
  "permissions.changed": null;
  /** The saved keys, the accounts or the connections turned off changed in the host. */
  "connections.changed": null;
  /**
   * What a model list reads may have changed: the connections, the routes,
   * or what a person may choose about a model. Carries no payload because
   * every listener re-reads the list.
   */
  "models.changed": null;
  /**
   * What the default model a new chat starts on is worked out from may have
   * changed: the default stored, the connections, or the account's state.
   * Carries no payload because every listener reads the default again.
   */
  "defaultModel.changed": null;
  /** Another image model is set, or none is. */
  "imageModel.changed": null;
  /** Another video model is set, or none is. */
  "videoModel.changed": null;
  /** The image model was cleared with the connection it was on. */
  "imageModel.reset": MediaModelReset;
  /** The video model was. */
  "videoModel.reset": MediaModelReset;
  /**
   * A connection's chat models were listed and written to the cache, which
   * this computer's `models.json` is written from.
   */
  "models.listed": null;
  /**
   * A Claude account's usage was read, or its reading was dropped with its
   * sign-in. Carries no payload because every listener reads it again
   * (`claudeUsageReading`).
   */
  "claudeUsage.changed": null;
  /**
   * The workspace skills directory changed: a skill was installed, revised, or
   * deleted. Carries no payload because every listener re-reads the list.
   */
  "skill.changed": null;
  /**
   * A chat's working files changed from Settings › Storage: `files` as they
   * are once put back, or null once they went to the Trash or were found gone.
   */
  "workingFiles.changed": { chatId: ChatId; files: null | WorkingFiles };
  /**
   * A project's folder or record changed on disk, by the app or anyone else
   * (`changesTo`). Carries no payload because every listener re-reads the list.
   */
  "project.changed": null;
  /**
   * A choice of how the agent works changed, here or on another computer
   * (`lib/settings/`). Carries no payload because every listener reads it
   * again.
   */
  "setting.changed": null;
}>({
  // Per subscription, starting empty when it subscribes: what a subscriber
  // that is still busy with one event holds of the ones after it. Many of
  // these carry something that cannot be read back later (a tool call
  // starting), so they queue rather than leave only the newest. A live route
  // re-reading state on them collapses a burst into one read (`liveRead`),
  // so queuing costs it nothing.
  maxBufferedEvents: 100,
  name: "workspace publisher",
});
