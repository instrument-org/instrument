import { UNTITLED_CHAT_TITLE } from "../../constants";
import { type Session } from "../../schemas/session";
import { type StoreId } from "../../schemas/store-id";
import { type FoldedSession } from "./fold";

/**
 * A folded session in the shape its callers have always read a session in:
 * a task's row when its header names a parent, else the chat's own.
 * The settings say what was set and when, so each `*At` is when its setting
 * was made; a stop holds until a message or a turn's begin comes after it;
 * the title is the newest title setting, else the one it reads as started
 * with.
 */
export function sessionOf(session: FoldedSession): Session.Type {
  const { rollover, settings, stopped } = session;
  const title = settings.title;
  const unread = settings.unread;
  const turnSinceStop =
    stopped !== undefined &&
    (session.messages.some(
      (message) =>
        message.role === "user" && message.metadata.createdAt > stopped.at,
    ) ||
      session.turnRecords?.some(
        ({ at, t }) => t === "turnBegan" && at > stopped.at,
      ) === true);
  const row = {
    createdAt: session.createdAt,
    id: session.id,
    ...(rollover && {
      rolledOverAfterMessageId: rollover.after,
      ...(rollover.usableTokens !== undefined && {
        rolledOverUnderUsableTokens: rollover.usableTokens,
      }),
      ...(rollover.windows !== undefined && {
        rolloverWindows: rollover.windows,
      }),
    }),
    ...(stopped && !turnSinceStop && { stoppedBy: stopped.by }),
    title: title?.value.text ?? startedTitle(session),
    // The app's name is still the app's once it settles it, and a rename
    // the user typed never matches a line the app wrote.
    ...(title &&
      (title.value.auto || title.value.text === session.appTitle) && {
        titleByApp: true,
      }),
    ...(title && !title.value.auto && { titleSettledAt: title.at }),
    updatedAt: session.updatedAt,
  };
  if (session.parent !== undefined) {
    return {
      ...row,
      ...(session.forkedAt !== undefined && {
        forkedAtMessageId: session.forkedAt,
      }),
      ...(session.handle !== undefined && { handle: session.handle }),
      parentId: session.parent,
    };
  }
  // A task's log may carry marks a chat's does; only the chat's are read.
  return {
    ...row,
    ...(settings.archived?.value && { archivedAt: settings.archived.at }),
    ...(settings.starred?.value && { starredAt: settings.starred.at }),
    ...(settings.project?.value && { project: settings.project.value }),
    ...(settings.schedule?.value && { schedule: settings.schedule.value }),
    ...(session.startedAs !== undefined && { startedAs: session.startedAs }),
    ...(unread?.value && {
      unreadAt: unread.at,
      ...(unread.value === "marked" && { unreadByUser: true }),
    }),
  };
}

/**
 * The title a session reads as before any setting names it. A task's is the
 * one it was started with. A chat's own session is started as its opening
 * ask's first words, for a device that has its log and not yet the settings
 * naming it; here it reads as untitled, so the app still names it and
 * `shownTitle` shows those same words meanwhile.
 */
function startedTitle(start: {
  parent?: StoreId.Session | undefined;
  startedAs?: string | undefined;
}): string {
  return (
    (start.parent === undefined ? undefined : start.startedAs) ??
    UNTITLED_CHAT_TITLE
  );
}
