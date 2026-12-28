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
 */

/** Something wrong with a chat once all is quiet. */
export interface Problem {
  /** The messages, by id, and the titles that are not where they should be. */
  missing: readonly string[];
  /** Whether it is that a line's number comes twice in one file. */
  repeatsNumber?: boolean;
  what: string;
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
        (chat.wasPutBack &&
          (chat.fromOlderBuild.has(each) ||
            chat.passedOver.has(each) ||
            chat.setAside.has(each))),
    )
  );
}
