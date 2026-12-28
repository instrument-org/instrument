import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  ChatFilesSchema,
  filesHandedOver,
  filesOfChat,
  HandedOverFileSchema,
} from "../../../lib/chat/chat-files";
import { recordChanges } from "../../../lib/record-changes";
import {
  computersHolding as computersHoldingFiles,
  resolveWorkspaceFilePaths,
} from "../../../lib/resolve-workspace-file-path";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { base } from "../../base";
import { distinct, liveRead } from "../../live-read";

/**
 * Where the files a task named sit on the computer, by the path the task
 * wrote. The person's side of the window works in those paths: a viewer
 * reads the bytes by one, a tab is addressed by one, and the agent's own
 * paths are translated once, here, on their way to the screen. Null for a
 * path outside everything the task can reach, and for one that is no path
 * this computer can read, each on its own. A file the person attached in the
 * workspace (`workspace:/...`) is answered wherever the workspace is.
 */
const hostPaths = base
  .input(
    z.object({
      // Checked one by one as each is resolved, so a path that is not one
      // of ours maps to null rather than refusing the whole surface.
      filePaths: z.array(z.string()),
      chatId: ChatIdSchema,
    }),
  )
  .output(z.record(z.string(), z.string().nullable()))
  .handler(async ({ input: { filePaths, chatId } }) =>
    Object.fromEntries(await resolveWorkspaceFilePaths({ filePaths, chatId })),
  );

/**
 * The computer that has each file a message written on another computer
 * named in a folder only that computer has, by its name, for a card to say
 * where the file is rather than only that it is not here. A path that has a
 * place here, or is in the workspace, is left out.
 */
const computersHolding = base
  .input(
    z.object({
      filePaths: z.array(z.string()),
      chatId: ChatIdSchema,
    }),
  )
  .output(z.record(z.string(), z.string()))
  .handler(async ({ input: { filePaths, chatId } }) =>
    Object.fromEntries(await computersHoldingFiles({ filePaths, chatId })),
  );

/** Every chat's files that are on this computer, for a search over them and for the chats one came from. */
const handedOver = base
  .output(HandedOverFileSchema.array())
  .handler(({ context }) => filesHandedOver(context.services.workspace));

/** What a chat made and was sent, read again as its messages are written. */
export const liveChatFiles = base
  .input(z.object({ chatId: ChatIdSchema }))
  .output(eventIterator(ChatFilesSchema))
  .handler(async function* ({ context, input: { chatId }, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === chatId && change.kind === "messages",
            live: false,
          }),
        ],
        read: () => filesOfChat(context.services.workspace, chatId),
      }),
    );
  });

export const chatFiles = {
  computersHolding,
  handedOver,
  hostPaths,
};
