import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { absolutePathJoin } from "../../lib/absolute-path-join";
import { chatTitle } from "../../lib/chat-info";
import { type RecordsCopier } from "../../lib/local-records/copier-client";
import { installedRecordsCopier } from "../../lib/local-records/held-copies";
import { ChatIdSchema } from "../../schemas/chat-id";
import { outputFolderPath } from "../../lib/chat/output-folder";
import {
  listInvalidChatFolders,
  trashInvalidChatFolder,
} from "../../lib/invalid-chat-folders";
import { TypedError } from "../../lib/errors";
import { officeStorage, removeOffice } from "../../lib/office/install";
import { chatsDir } from "../../lib/record-folders";
import {
  listWorkingFiles,
  putBackWorkingFiles,
  trashWorkingFiles,
} from "../../lib/working-files";
import { base, toORPCError } from "../base";
import { distinct, liveRead } from "../live-read";
import { publisher } from "../publisher";
import { workspacePlaces } from "../../lib/workspace-places";

const InvalidFolderSchema = z.object({
  name: z.string(),
  path: z.string(),
  reason: z.string(),
});

/**
 * Where the workspace is kept, and where finished work goes when nobody said
 * where (`outputFolderPath`), which is the workspace's own folder once the
 * person picked one.
 */
const location = base
  .output(z.object({ outputFolder: z.string(), rootDir: z.string() }))
  .handler(() => ({
    outputFolder: outputFolderPath(),
    rootDir: workspacePlaces().rootDir,
  }));

// Folders under chats/ that the app can't open as a chat (bad name, missing or
// corrupt settings, or unreadable records). Surfaced so the user can discover
// and trash them, rather than reported as an exception on every scan.
const listInvalidFolders = base
  .output(InvalidFolderSchema.array())
  .handler(async ({ context }) =>
    (await listInvalidChatFolders(context.services.workspace)).map(
      (folder) => ({
        ...folder,
        path: absolutePathJoin(chatsDir(), folder.name),
      }),
    ),
  );

const trashInvalidFolder = base
  .input(z.object({ name: z.string() }))
  .output(z.void())
  .handler(async ({ context, errors, input: { name } }) => {
    const result = await trashInvalidChatFolder(
      context.services.workspace,
      name,
      context.services,
    );
    if (result.isErr()) {
      throw toORPCError(result.error, errors);
    }
  });

/**
 * The LibreOffice the app downloaded for `office`, with its size on disk,
 * or null when there is none.
 */
const officeInstall = base
  .output(
    z
      .object({ bytes: z.number(), path: z.string(), version: z.string() })
      .nullable(),
  )
  .handler(async () => (await officeStorage()) ?? null);

/**
 * Removes it; the next `office` call downloads it again. Refused while it
 * is being installed.
 */
const removeOfficeInstall = base
  .output(z.object({ removed: z.boolean() }))
  .handler(async () => ({ removed: (await removeOffice()) === undefined }));

const WorkingFilesSchema = z.object({
  bytes: z.number(),
  chatId: ChatIdSchema,
  files: z.number(),
  lastMessageAt: z.number(),
  path: z.string(),
  title: z.string(),
});

/** Every chat's work folder on this computer with files in it, biggest first. */
const listWorkingFilesRoute = base
  .output(WorkingFilesSchema.array())
  .handler(({ context }) =>
    listWorkingFiles(context.services.workspace, context.services.trash),
  );

/**
 * Each chat whose work folder goes to the Trash (`files` null) or is put
 * back, as it is, for a list in another window to follow without every folder
 * being sized again.
 */
const workingFilesChangedRoute = base
  .output(
    eventIterator(
      z.object({ chatId: ChatIdSchema, files: WorkingFilesSchema.nullable() }),
    ),
  )
  .handler(async function* ({ signal }) {
    yield* publisher.subscribe("workingFiles.changed", { signal });
  });

/**
 * Moves a chat's work folder to the Trash, leaving the chat. Answers what
 * `putBack` takes, or null when it can't come back from there, and whether
 * there were files to move.
 */
const trashWorkingFilesRoute = base
  .errors({ CHAT_WORKING: {} })
  .input(z.object({ chatId: ChatIdSchema }))
  .output(z.object({ moved: z.boolean(), putBack: z.string().nullable() }))
  .handler(async ({ context, errors, input }) => {
    const result = await trashWorkingFiles({
      chatId: input.chatId,
      trash: context.services.trash,
      workspace: context.services.workspace,
    });
    if (result.isErr()) {
      if (result.error instanceof TypedError.Conflict) {
        throw errors.CHAT_WORKING({
          cause: result.error,
          message: result.error.message,
        });
      }
      throw toORPCError(result.error, errors);
    }
    return result.value;
  });

const putBackWorkingFilesRoute = base
  .input(z.object({ chatId: ChatIdSchema, putBack: z.string() }))
  .output(z.void())
  .handler(({ context, input }) =>
    putBackWorkingFiles({
      chatId: input.chatId,
      putBack: input.putBack,
      trash: context.services.trash,
      workspace: context.services.workspace,
    }),
  );

const RecordsSyncSchema = z
  .object({
    /** Chats in the workspace folder whose records are still coming to this computer. */
    arriving: z.array(z.string()),
    /** How many chats have been arriving since none were, those here since included. */
    arrivingTotal: z.number(),
    /** Files the sync service keeps in the cloud that are downloading or waiting to. */
    downloads: z.number(),
    /** Chats a file of which could not be copied, with the chat's title where it has one. */
    failed: z.array(
      z.object({
        chat: z.string(),
        error: z.string(),
        title: z.string().optional(),
      }),
    ),
    /** Whether the workspace folder is missing, so copying waits until it is back. */
    folderMissing: z.boolean(),
    /** Whether the workspace folder is not answering, so copying waits on it. */
    heldUp: z.boolean(),
    /** Whether the whole workspace folder has been looked through since the app started. */
    lookedOnce: z.boolean(),
    /** When this computer and the workspace folder last matched, in epoch milliseconds. */
    syncedAt: z.number().optional(),
    /** This computer's files waiting to be copied to the workspace folder. */
    toSend: z.number(),
  })
  .nullable();

/** Fires on each status the copier says, until `signal`. */
async function* statusChanges(
  copier: RecordsCopier,
  signal: AbortSignal | undefined,
): AsyncGenerator<void> {
  // In an object, so the loop reads what the listener set since.
  const heard = { said: false };
  let wake: (() => void) | undefined;
  const stop = copier.onStatus(() => {
    heard.said = true;
    wake?.();
  });
  const aborted = () => wake?.();
  signal?.addEventListener("abort", aborted);
  try {
    while (!signal?.aborted) {
      if (heard.said) {
        heard.said = false;
        yield;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    stop();
    signal?.removeEventListener("abort", aborted);
  }
}

async function recordsSync(
  copier: RecordsCopier,
): Promise<z.output<typeof RecordsSyncSchema>> {
  const status = copier.status ?? {
    arriving: [],
    arrivingTotal: 0,
    downloads: 0,
    failed: [],
    folderMissing: false,
    heldUp: false,
    lookedOnce: false,
    toSend: 0,
  };
  return {
    ...status,
    failed: await Promise.all(
      status.failed.map(async (each) => {
        const id = ChatIdSchema.safeParse(each.chat);
        const title = id.success
          ? await chatTitle(id.data).catch(() => undefined)
          : undefined;
        return { ...each, ...(title !== undefined && { title }) };
      }),
    ),
  };
}

/**
 * How far the copy of the workspace's records on this computer is from the
 * workspace folder, as the copier last said; null where no copier runs.
 */
const liveRecordsSync = base
  .output(eventIterator(RecordsSyncSchema))
  .handler(async function* ({ signal }) {
    const copier = installedRecordsCopier();
    if (!copier) {
      yield null;
      return;
    }
    yield* distinct(
      liveRead({
        changes: [statusChanges(copier, signal)],
        read: () => recordsSync(copier),
      }),
    );
  });

export const storage = {
  invalidFolders: {
    list: listInvalidFolders,
    trash: trashInvalidFolder,
  },
  live: {
    recordsSync: liveRecordsSync,
  },
  location,
  office: {
    get: officeInstall,
    remove: removeOfficeInstall,
  },
  workingFiles: {
    events: { changed: workingFilesChangedRoute },
    list: listWorkingFilesRoute,
    putBack: putBackWorkingFilesRoute,
    trash: trashWorkingFilesRoute,
  },
};
