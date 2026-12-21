import ms from "ms";
import { errAsync, ResultAsync } from "neverthrow";
import fs from "node:fs/promises";

import { type WorkspaceActorRef } from "../machines/workspace";
import { type ChatId } from "../schemas/chat-id";
import { type AbsolutePath } from "../schemas/paths";
import { type WorkspaceConfig } from "../types";
import { absolutePathJoin } from "./absolute-path-join";
import { keepAnswersOf } from "./actions/read";
import { killChatBackgroundProcesses } from "./background-processes";
import { TypedError } from "./errors";
import { pathExists } from "./path-exists";
import { forgetChatPermissions } from "./permissions/rules";
import { chatGone } from "./chat-gone";
import { installedRecordsCopier } from "./local-records/held-copies";
import {
  finishPutBackAsides,
  mergePutBackAside,
  putBackAsideDir,
} from "./local-records/chat-files";
import {
  chatDir,
  isPrivateChat,
  resolveChat,
  sessionOfChat,
} from "./record-folders";
import { closeAgentBrowserSessionsForSessions } from "./agent-browser-cleanup";
import { writingChatRecords } from "./records/chat-records";
import { ownWorkFolder, workDir } from "./work-dir";
import { listChildTasks } from "./chat/children";
import { closeChatTabs } from "./chat/tab-cap";
import { forgetSessions } from "./tab-activity";
import { STOP_FAILSAFE_MS } from "../machines/session";

/**
 * How long the trash waits for the chat's sessions to end once told to
 * stop: past the failsafe that tears down an agent that will not, with room
 * for the cut-off turn it then writes.
 */
const SESSIONS_END_MS = STOP_FAILSAFE_MS + ms("3 seconds");

/** How often the trash looks whether the chat's sessions have ended. */
const SESSIONS_POLL_MS = 50;

/**
 * Waits between tries at deleting a folder or moving it to the trash. On
 * Windows neither works while anything has a file in it open, and what had
 * one (a command just ended, the indexer, a virus scan) lets go within
 * moments.
 */
const RETRY_DELAYS_MS = [ms("500 milliseconds"), ms("1.5 seconds")];

/**
 * Puts a chat in the trash with every task it started, which are sessions in
 * its store. Every agent of the chat's, its tasks' included, is stopped and
 * refused new messages, so nothing it does meanwhile starts a task that would
 * be missed; what any of them left running is killed; then its
 * record folder and its work folder each go to the trash in one piece,
 * where the system's own put-back returns each to its place. The index
 * forgets it once its records are gone; a work folder that will not go is
 * reported and left.
 *
 * Answers what puts the chat back (`putBackChat`): the Trash's ids for its
 * records and its work folder, or null when either can't come back from
 * there. Refuses a chat already being trashed, whose first trash answers
 * that. A private chat is deleted for good (`deletePrivateChat`).
 */
export function trashChat(chat: {
  id: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}) {
  return removeChat({ ...chat, deletes: isPrivateChat(chat.id) });
}

/**
 * Deletes a private chat for good, as its only message is taken back or the private
 * session ends: what `trashChat` does, with its records and its work folder
 * deleted rather than moved to the trash, and nothing of it kept in the
 * action log. The work folder goes first, and one that will not go fails
 * the delete and keeps the records, whose folder's name is what the launch
 * sweep finds the work folder by.
 */
export function deletePrivateChat(chat: {
  id: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}) {
  return removeChat({ ...chat, deletes: true });
}

/** `trashChat`, or with `deletes`, `deletePrivateChat`. */
async function removeChat({
  deletes,
  id,
  workspaceConfig,
  workspaceRef,
}: {
  deletes: boolean;
  id: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}) {
  if (workspaceRef.getSnapshot().context.chatsBeingTrashed.includes(id)) {
    return errAsync(
      new TypedError.Conflict("That chat is already being deleted."),
    );
  }
  return ResultAsync.fromPromise(
    (async () => {
      workspaceRef.send({ type: "prepareToTrashChat", value: { id } });
      let releaseRecords: (() => void) | undefined;

      // Background processes outlive the turn that started them, so the chat
      // going away is what ends them. Wait for that here: their logs live inside
      // the work folder about to be deleted, and an orphaned dev server would go
      // on writing into the trashed folder and holding its port.
      const backgroundCleanedUp = killChatBackgroundProcesses(id);

      // Awaited rather than raced, because it is already bounded and its logs are
      // about to be deleted. A process that will not confirm it stopped is still
      // recorded rather than thrown, so it cannot make the chat undeletable.
      await backgroundCleanedUp.catch((error: unknown) => {
        workspaceConfig.captureException(error);
      });
      // A stopped session still writes how its turn ended and lets go of
      // what its commands had open, so the folders go once every session
      // has ended. One that has not by the deadline is past its own
      // failsafe, and its records are refused below all the same.
      await sessionsEnded(workspaceRef, id);
      // Every session's agent-browser daemons, read before the store goes.
      const sessions = [
        sessionOfChat(id),
        ...(await listChildTasks(id)).map((task) => task.id),
      ].filter((session) => session !== undefined);
      await closeAgentBrowserSessionsForSessions(sessions).catch(
        (error: unknown) => {
          workspaceConfig.captureException(error);
        },
      );
      // And every tab its agents opened, the ones the person used too, since
      // the chat they belong to is gone.
      await closeChatTabs(id, { trashed: true }).done.catch(
        (error: unknown) => {
          workspaceConfig.captureException(error);
        },
      );
      forgetSessions(sessions);

      try {
        const chatId = id;

        // Delete node_modules folder before trashing to avoid issues with hard links.
        // On Windows (and potentially other OS) with PNPM hard links, trashing
        // node_modules will fail. Since node_modules can be recreated, we delete
        // it first using the fastest removal method available.
        const work = workDir(chatId);
        const nodeModulesPath = absolutePathJoin(work, "node_modules");
        // The app removes as itself, outside every sandbox, and a program
        // the agent ran can put a link at any name in the work folder, its
        // own included: a work folder reached through one is not the
        // chat's, and is left where it is.
        const ownWork = (() => {
          try {
            ownWorkFolder(work);
            return true;
          } catch {
            return false;
          }
        })();

        // A package that will not go leaves its folder to the work folder's
        // own trash below, which reports and leaves one that will not move,
        // rather than keeping the chat.
        if (ownWork && (await pathExists(nodeModulesPath))) {
          await rmrf(nodeModulesPath).catch((error: unknown) => {
            workspaceConfig.captureException(error);
          });
        }

        // What it was allowed and refused is let go with it below; the
        // answers go into the action log first, read while its title is,
        // but for a private chat's, which nothing keeps.
        if (!deletes) {
          await keepAnswersOf([chatId]).catch((error: unknown) => {
            workspaceConfig.captureException(error);
          });
        }

        // Its records let go once every session of it has stopped, and take
        // nothing more until the index has forgotten the chat: an append
        // landing after the folder went would make it again.
        const records = chatDir(chatId);
        releaseRecords = await writingChatRecords()?.refuse(id);

        if (deletes && ownWork) {
          await rmrf(work);
        }

        // The records first: once they are gone the chat is, and a work
        // folder that would not follow is only files left behind. The
        // copier takes them out of the workspace folder once the local
        // copy is gone, and leaves them there while it is not.
        // A private chat's records are outside what the copier copies.
        const copier = deletes ? undefined : installedRecordsCopier();
        copier?.chatTrashing(chatId);
        const recordsBack = await (
          deletes
            ? rmrf(records).then(() => null)
            : toTrash(workspaceConfig, records)
        ).catch((error: unknown) => {
          copier?.chatPutBack(chatId);
          throw error;
        });
        copier?.chatTrashed(chatId);
        // What it was allowed and refused goes with it: its grants would
        // only pile up in the file, and a chat put back asks again.
        await forgetChatPermissions(chatId).catch((error: unknown) => {
          workspaceConfig.captureException(error);
        });
        await chatGone(chatId);
        // A chat whose agent never ran a command has no work folder.
        let workBack: null | string | undefined;
        if (ownWork && !deletes) {
          workBack = await toTrash(workspaceConfig, work).catch(
            (error: unknown) => {
              workspaceConfig.captureException(error);
              return null;
            },
          );
        }

        const putBack =
          recordsBack === null || workBack === null
            ? null
            : [recordsBack, ...(workBack === undefined ? [] : [workBack])];
        return { id, putBack };
      } finally {
        releaseRecords?.();
        workspaceRef.send({
          type: "removeChatBeingTrashed",
          value: { id },
        });
      }
    })(),
    (error: unknown) =>
      new TypedError.FileSystem(
        error instanceof Error ? error.message : "Unknown error",
        { cause: error },
      ),
  );
}

/**
 * Puts a chat `trashChat` took back from the Trash: its records, then its
 * work folder, by the ids it answered, and the index finds it again, so it
 * is listed with its tasks. What it was allowed stays forgotten, and asks
 * again. A folder of the chat made again meanwhile is merged into the one
 * put back, and where a file differs the one put back is kept in
 * `asides/`. Throws with why when its records can't come back; a work
 * folder that won't is reported and left.
 */
export async function putBackChat({
  id,
  putBack,
  workspaceConfig,
}: {
  id: ChatId;
  putBack: readonly string[];
  workspaceConfig: WorkspaceConfig;
}): Promise<void> {
  const [records, ...rest] = putBack;
  const { putBackFromTrash } = workspaceConfig;
  if (records === undefined || !putBackFromTrash) {
    throw new Error("That chat can't be put back.");
  }
  // Sent whole to the workspace folder once its local copy is back.
  const copier = installedRecordsCopier();
  const here = absolutePathJoin(workspaceConfig.chatsDir, id);
  // One an earlier put back of the chat left when the app ended.
  await finishPutBackAsides(workspaceConfig.chatsDir, id);
  // A folder of the chat made while it was in the Trash (another device
  // wrote in it, and the copier took that in) is moved out of the way
  // under a temporary name the copier passes over, and merged into what
  // comes back. The copier leaves the chat alone meanwhile.
  let cameBack: string | undefined;
  if (await pathExists(here)) {
    copier?.chatTrashing(id);
    cameBack = putBackAsideDir(workspaceConfig.chatsDir, id);
    await fs.rename(here, cameBack);
  } else {
    copier?.chatPutBack(id);
  }
  try {
    await putBackFromTrash(records);
  } catch (error) {
    if (cameBack !== undefined) {
      await fs.rename(cameBack, here).catch((cause: unknown) => {
        workspaceConfig.captureException(cause);
      });
      copier?.chatPutBack(id);
    }
    throw error;
  }
  if (cameBack !== undefined) {
    await mergePutBackAside(workspaceConfig.chatsDir, id, cameBack);
  }
  copier?.chatPutBack(id);
  for (const each of rest) {
    await putBackFromTrash(each).catch((error: unknown) => {
      workspaceConfig.captureException(error);
    });
  }
  resolveChat(id);
}

/**
 * Resolves once no session of the chat is still running, or at the
 * deadline. A session that has ended drops out of the chat's refs, and one
 * on its way out reports itself no longer active.
 */
async function sessionsEnded(workspaceRef: WorkspaceActorRef, id: ChatId) {
  const deadline = Date.now() + SESSIONS_END_MS;
  const running = () =>
    (workspaceRef.getSnapshot().context.sessionRefsByChatId.get(id) ?? []).some(
      (ref) => ref.getSnapshot().status === "active",
    );
  while (running() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SESSIONS_POLL_MS));
  }
}

/**
 * Moves a folder to the trash, trying again while something lets go of it.
 * Answers the Trash's id for putting it back, or null when it can't come
 * back from there.
 */
export async function toTrash(
  workspaceConfig: WorkspaceConfig,
  item: AbsolutePath,
): Promise<null | string> {
  const { trashItem, trashItemUndoably } = workspaceConfig;
  let back: null | string = null;
  await whileLetGo(item, async () => {
    if (trashItemUndoably) {
      back = await trashItemUndoably(item);
    } else {
      await trashItem(item);
    }
  });
  return back;
}

/**
 * Deletes a folder, trying again while something lets go of it. Node's own
 * `maxRetries` is not used: on Windows it keeps retrying a file another
 * program holds open for as long as that program does, which left a delete
 * waiting on a dev server that never lets go.
 */
export async function rmrf(path: AbsolutePath): Promise<void> {
  await whileLetGo(path, () =>
    fs.rm(path, { force: true, maxRetries: 0, recursive: true }),
  );
}

/**
 * Runs `act` on `item`, again after each of {@link RETRY_DELAYS_MS} while it
 * fails and the item is still there, and throws the last failure.
 */
async function whileLetGo(item: AbsolutePath, act: () => Promise<void>) {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      await act();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!(await pathExists(item))) {
        return;
      }
    }
  }
  await act();
}
