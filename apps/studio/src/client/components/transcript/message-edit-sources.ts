import {
  MESSAGE_FENCE,
  type MessageDraft,
  parseMessage,
  type StoreId,
  type Turn,
} from "@instrument-org/workspace/client";
import { createContext } from "react";

import {
  type ComparedMessage,
  findMessageEdit,
  isSentAlike,
} from "../reply-blocks/message-edits";
import { normalizeReplyBlocks } from "../reply-blocks/normalize-reply-blocks";

/**
 * The messages of earlier turns that one a turn's reply wrote may be a new
 * version of, newest first (`findMessageEdit`). Absent outside a
 * transcript's turn, and in a turn whose replies wrote no message.
 */
export const MessageEditSourcesContext = createContext<
  readonly ComparedMessage[] | undefined
>(undefined);

/**
 * The messages whose cards a card in a later turn replaces, by
 * `revisedMessageKey`: a later message of the same kind, sent the same way to
 * the same recipient, made from its words (`findMessageEdit`) or repeating
 * them. One that shares only the recipient is a message of its own. A later
 * message may say the very same words, so the key says which reply wrote it.
 * Empty outside a transcript.
 */
export const RevisedMessagesContext = createContext<ReadonlySet<string>>(
  new Set(),
);

/** What names a message among those a later card replaces. */
export function revisedMessageKey(
  partId: StoreId.Part,
  { body, kind, to }: Pick<MessageDraft, "body" | "kind" | "to">,
): string {
  return [partId, kind, to ?? "", body.trim()].join("\n");
}

/** A message and the part of the reply that wrote it. */
interface WrittenMessage {
  message: MessageDraft;
  partId: StoreId.Part;
}

// A turn keeps its object while its messages do (`turnsOf`), so only the one
// still arriving is read again.
const writtenByTurn = new WeakMap<Turn, WrittenMessage[]>();

/** The messages a turn's replies wrote, oldest first. */
function writtenIn(turn: Turn): WrittenMessage[] {
  const known = writtenByTurn.get(turn);
  if (known) {
    return known;
  }
  const messages = turn.replies.flatMap((reply) =>
    reply.parts.flatMap((part) =>
      part.type === "text"
        ? messagesIn(part.text).map((message) => ({
            message,
            partId: part.metadata.id,
          }))
        : [],
    ),
  );
  writtenByTurn.set(turn, messages);
  return messages;
}

/** The messages with a body a reply's text wrote, however it wrapped them. */
function messagesIn(text: string): MessageDraft[] {
  if (!/message/i.test(text)) {
    return [];
  }
  return [...normalizeReplyBlocks(text).matchAll(MESSAGE_FENCE)].flatMap(
    (match) => {
      const message = parseMessage(match.groups?.body ?? "");
      return message.body ? [message] : [];
    },
  );
}

/** Whether a message is an earlier one sent alike, repeated or reworked. */
function isMadeFrom(message: MessageDraft, earlier: MessageDraft): boolean {
  return (
    isSentAlike(message, earlier) &&
    (message.body.trim() === earlier.body.trim() ||
      findMessageEdit(message, [earlier]) !== undefined)
  );
}

// What a turn's messages replace, kept while the sources they were found
// among stay the same array (`keptEditSources`).
const revisedByTurn = new WeakMap<
  Turn,
  { keys: string[]; sources: readonly ComparedMessage[] }
>();

/**
 * The messages a card in a later turn replaces (`RevisedMessagesContext`),
 * from the sources `keptEditSources` gave each turn. `kept.current` is what
 * the last call returned, given back while it holds the same messages, and
 * becomes what is returned.
 */
export function keptRevisedMessages(
  kept: { current: ReadonlySet<string> },
  turns: readonly Turn[],
  sources: ReadonlyMap<StoreId.Message, readonly ComparedMessage[]>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  const earlier: WrittenMessage[] = [];
  for (const turn of turns) {
    const messages = writtenIn(turn);
    const theirs = sources.get(turn.id);
    if (theirs) {
      const known = revisedByTurn.get(turn);
      const found =
        known?.sources === theirs
          ? known.keys
          : messages.flatMap(({ message }) =>
              earlier
                .filter(({ message: each }) => isMadeFrom(message, each))
                .map((each) => revisedMessageKey(each.partId, each.message)),
            );
      revisedByTurn.set(turn, { keys: found, sources: theirs });
      for (const key of found) {
        keys.add(key);
      }
    }
    earlier.push(...messages);
  }
  const was = kept.current;
  if (keys.size !== was.size || [...keys].some((key) => !was.has(key))) {
    kept.current = keys;
  }
  return kept.current;
}

/**
 * The sources of each turn whose replies wrote a message: every earlier
 * turn's messages, newest first. A turn whose sources read as before keeps
 * its array, so a token streaming into the last reply redraws no card.
 */
export function keptEditSources(
  kept: Map<StoreId.Message, readonly ComparedMessage[]>,
  turns: readonly Turn[],
): Map<StoreId.Message, readonly ComparedMessage[]> {
  const byTurn = new Map<StoreId.Message, readonly ComparedMessage[]>();
  const earlier: ComparedMessage[] = [];
  for (const turn of turns) {
    const messages = writtenIn(turn);
    if (messages.length > 0) {
      const next = earlier.toReversed();
      const was = kept.get(turn.id);
      byTurn.set(turn.id, was && isSameSources(was, next) ? was : next);
    }
    earlier.push(...messages.map(({ message }) => message));
  }
  kept.clear();
  for (const [key, value] of byTurn) {
    kept.set(key, value);
  }
  return byTurn;
}

function isSameSources(
  a: readonly ComparedMessage[],
  b: readonly ComparedMessage[],
): boolean {
  return (
    a.length === b.length &&
    a.every((source, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        isSentAlike(source, other) &&
        source.body === other.body &&
        source.subject === other.subject
      );
    })
  );
}
