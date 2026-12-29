/**
 * What a round may end with because of how a chat goes to the Trash and comes
 * back. This file is the only place that allows any of it, and it goes with
 * that way of deleting (`docs/plans/chats-delete-by-a-mark.md`).
 *
 * - A device that writes in a chat as another deletes it makes the chat's
 *   folder again with only what it wrote, or empty. The rest is in the system
 *   Trash of the computer that deleted it, or beside it for Put Back.
 * - A put back merges two copies of one log line by line, and readers pass
 *   over a line whose number is not past the one before it.
 * - What an older build wrote straight into the workspace folder is set aside
 *   there in a file of its own, sent once. A chat deleted and put back by a
 *   computer that did not have that file yet comes back without it, and only
 *   the computer that set it aside has it. Where the older build ran on the
 *   computer that puts the chat back, its log goes on from before that message
 *   with the same line numbers, and takes the place of the copies that have it.
 * - The copier that takes a deleted chat out of the workspace folder looks at
 *   each file and then removes the folder. A line an older build writes
 *   straight into the folder between the two is in no copy, and goes with it.
 * - The copier moves a chat aside as it follows another computer's delete,
 *   maybe as the app opens a file there, and the app reports that it is gone.
 * - A delete by a mark cut short before its `archived` line is finished as the
 *   app next starts, unless the chat was moved aside just then. It is finished
 *   at the start after that.
 * - A rename on one computer around a delete on the other can be on one of
 *   them alone once the chat is back, and a move or a put back that meets a
 *   file being written can join its lines midway, which the app reports and
 *   passes over.
 * - A copier that ends as it takes a chat in, before it notes that it has it,
 *   never learns that the other computer then moved the chat to its Trash, so
 *   the chat stays on the one computer.
 * - A chat moved to the Trash as the copier there takes a file of it in can
 *   have that file noted as here. The chat then comes back to that computer
 *   without it until the file next grows.
 * - A chat purged by one computer and then put back from an older build's
 *   Trash is on that computer alone: that build writes no `putBack`, and the
 *   other removes each copy of what the purge had read.
 */

/** Something wrong with a chat once all is quiet. */
export interface Problem {
  /** Whether it is one that may be, for a reason of its own (`deletion-check.ts`). */
  isKnown?: boolean;
  /** The messages, by id, and the titles that are not where they should be. */
  missing: readonly string[];
  /** Whether it is that a line's number comes twice in one file. */
  repeatsNumber?: boolean;
  what: string;
}

/** Whether what an app reported is a file it found gone as its chat was moved aside, or one whose lines met midway as the chat was moved or put back. */
export function isOfChatMovedAside(
  error: unknown,
  trashed: ReadonlySet<string>,
): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return "code" in error && error.code === "ENOENT"
    ? [...trashed].some((chat) => error.message.includes(chat))
    : trashed.size > 0 &&
        // oxlint-disable-next-line studio/no-word-matching -- the reader's own report, which has no code
        error.message.includes("begins inside a record");
}

export function isKnownTrashRace(
  { missing, repeatsNumber = false }: Problem,
  chat: {
    /** The messages an older build wrote straight into the workspace folder. */
    fromOlderBuild: ReadonlySet<string>;
    /** The messages and titles kept of the chat in any computer's Trash, or for its Put Back. */
    inTrash: ReadonlySet<string>;
    /** The messages on a line of the live chat that readers pass over. */
    passedOver: ReadonlySet<string>;
    /** The messages in a file set aside on a computer that the workspace folder lacks. */
    setAside: ReadonlySet<string>;
    wasPutBack: boolean;
    wasTrashed: boolean;
  },
): boolean {
  if (!chat.wasTrashed) {
    return false;
  }
  if (repeatsNumber) {
    return chat.wasPutBack;
  }
  return (
    missing.length > 0 &&
    missing.every(
      (each) =>
        chat.inTrash.has(each) ||
        chat.fromOlderBuild.has(each) ||
        (chat.wasPutBack &&
          (chat.passedOver.has(each) || chat.setAside.has(each))),
    )
  );
}
