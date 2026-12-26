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
 *   the computer that set it aside has it.
 * - The copier that takes a deleted chat out of the workspace folder looks at
 *   each file and then removes the folder. A line an older build writes
 *   straight into the folder between the two is in no copy, and goes with it.
 * - The copier moves a chat aside as it follows another computer's delete,
 *   maybe as the app opens a file there, and the app reports that it is gone.
 * - A delete by a mark cut short before its `archived` line is finished as the
 *   app next starts, unless the chat was moved aside just then. It is finished
 *   at the start after that.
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

/** Whether what an app reported is a file it found gone as its chat was moved aside. */
export function isOfChatMovedAside(
  error: unknown,
  trashed: ReadonlySet<string>,
): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ENOENT" &&
    [...trashed].some((chat) => error.message.includes(chat))
  );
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
