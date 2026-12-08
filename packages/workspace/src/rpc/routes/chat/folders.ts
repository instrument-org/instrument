import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { folderReach } from "../../../lib/chat/folder-reach";
import { RECORDS_READ_PROMPTLY_MS } from "../../../lib/chat-reads";
import { TypedError } from "../../../lib/errors";
import { readWithin } from "../../../lib/workspace-files";
import { leftOpenOf } from "../../../lib/chat/left-open";
import { recordChanges } from "../../../lib/record-changes";
import { effectiveFolderAccess } from "../../../lib/workspace-fs-layout";
import { LayoutTabSchema } from "../../../schemas/group-layout";
import { MountedFolder } from "../../../schemas/mounted-folder";
import { type ChatId, ChatIdSchema } from "../../../schemas/chat-id";
import { base } from "../../base";
import { distinct, liveRead } from "../../live-read";

/**
 * The folders a chat reaches, by the name each is mounted under: more than
 * it holds grants for (folder-reach.ts). Each carries the access its mount
 * gets, so a folder holding the app's own data (the home folder) reads as
 * read-only, the way the agent meets it. Read again when the chat's settings
 * move (a grant) or its session row does (a project it is filed under, whose
 * folders it reaches).
 */
export const liveChatFolders = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(z.record(z.string(), MountedFolder.Schema)))
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "settings" || change.kind === "session"),
            live: false,
          }),
        ],
        // The window waits on this to open the chat, as on its `info`.
        read: () =>
          readWithin(
            reachedFolders(input.id),
            RECORDS_READ_PROMPTLY_MS,
            () =>
              new TypedError.Storage(
                `Chat ${input.id}'s records did not read in time`,
              ),
          ),
      }),
    );
  });

/**
 * The pages, files and folders the chat's tab group had open beside it as
 * its records last saw it (`leftOpenOf`), or null: what the end of a
 * reopened chat offers to open again. Read again when the chat writes a
 * message, which is when a send records the group.
 */
export const liveChatLeftOpen = base
  .input(z.object({ id: ChatIdSchema }))
  .output(
    eventIterator(
      z
        .object({
          at: z.coerce.date(),
          chatTab: z.string().optional(),
          tabs: z.array(
            LayoutTabSchema.pick({
              address: true,
              byAgent: true,
              kind: true,
              title: true,
            }).extend({
              ids: z.array(z.string()),
              wasUp: z.boolean().optional(),
            }),
          ),
        })
        .nullable(),
    ),
  )
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id && change.kind === "messages",
            live: false,
          }),
        ],
        read: async () => (await leftOpenOf(input.id)) ?? null,
      }),
    );
  });

async function reachedFolders(chatId: ChatId) {
  return Object.fromEntries(
    Object.entries(await folderReach(chatId)).map(([name, folder]) => [
      name,
      { ...folder, access: effectiveFolderAccess(folder) },
    ]),
  );
}
