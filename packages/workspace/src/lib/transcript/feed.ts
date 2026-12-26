import { isEqual } from "radashi";

import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import {
  type InstructionsChange,
  instructionsChanges,
} from "./instructions-changes";
import { type PersonFiles, PersonFilesReader } from "./person-files";
import {
  type TranscriptMessage,
  transcriptMessage,
  type TranscriptPart,
  type WrittenOn,
} from "./transcript-message";
import { opensTurn } from "./turns-of";

/** What a reader holds of a session's transcript. */
export interface TranscriptFeed {
  /** There are earlier turns than these, read by asking for them. */
  hasOlder: boolean;
  messages: TranscriptMessage[];
  /**
   * How many of the session's own turns are above these, counted by the
   * messages that open one. A task's turns from its chat fold into one line,
   * so none of them counts.
   */
  olderTurns: number;
  /** Which files are the person's, by the whole session rather than the messages here. */
  personFiles?: PersonFiles;
}

/** One part that moved: its whole self, or just the words added to it. */
type PartPatch =
  | {
      kind: "append";
      messageId: StoreId.Message;
      partId: StoreId.Part;
      text: string;
    }
  | { kind: "part"; messageId: StoreId.Message; part: TranscriptPart };

/**
 * What the feed sends: the end of the session first, then only what moved. A
 * token arriving is a few words, not the message they land in, and a message
 * of a hundred calls costs what its one running call costs.
 */
export type TranscriptFeedEvent =
  | ({ kind: "reset" } & TranscriptFeed)
  | {
      kind: "change";
      /**
       * The order of the messages sent so far, where a new one does not go by
       * its id: a computer the message was moved from wrote it late, and it
       * goes above the newer computer's (`inRunOrder`).
       */
      order?: StoreId.Message[];
      patches: PartPatch[];
      /** Sent again only when a message says something new of them. */
      personFiles?: PersonFiles;
      removed: StoreId.Message[];
      upserted: TranscriptMessage[];
    };

/** The computer each message the person sent was sent on, by message. */
export type WrittenOnByMessage = ReadonlyMap<StoreId.Message, WrittenOn>;

/** What each message brought of changed instructions, by message (`instructionsChanges`). */
export type InstructionsChangesByMessage = ReadonlyMap<
  StoreId.Message,
  InstructionsChange[]
>;

/**
 * How many turns a reader is given at a time. A page is drawn and laid out in
 * one frame, so its length is how long the window freezes as a chat opens and
 * each time a reader nears the top; it only has to fill a tall window.
 */
const TURNS_PER_PAGE = 8;

/**
 * Where the last `turns` turns of `messages` before `upTo` start, or further up
 * where a turn holding one of `through` does.
 */
function pageStart(
  messages: readonly (Parameters<typeof opensTurn>[0] & {
    id: StoreId.Message;
  })[],
  {
    through = [],
    turns = TURNS_PER_PAGE,
    upTo = messages.length,
  }: { through?: readonly StoreId.Message[]; turns?: number; upTo?: number },
): number {
  const wanted = new Set(through);
  const first =
    wanted.size === 0 ? -1 : messages.findIndex(({ id }) => wanted.has(id));
  let start = upTo;
  let opened = 0;
  let isWhole = false;
  while (
    start > 0 &&
    (opened < turns || (first !== -1 && (start > first || !isWhole)))
  ) {
    start--;
    const message = messages[start];
    isWhole = message !== undefined && opensTurn(message);
    if (isWhole) {
      opened++;
    }
  }
  return start;
}

/**
 * The messages of the last `turns` turns of `messages` (a whole session, oldest
 * first), up to `before` when it is given, and how many are left above them.
 * With `through`, as many more turns as it takes to have those messages.
 */
export function lastTurnsOf(
  messages: readonly SessionMessage.WithParts[],
  {
    before,
    chatId,
    sessionId,
    through,
    turns,
    writtenOn,
  }: {
    before?: StoreId.Message;
    /** The chat read, whose own moves between projects are not told as news. */
    chatId?: ChatId | undefined;
    /** The session read, whose own turns `olderTurns` counts; every turn without it. */
    sessionId?: StoreId.Session;
    through?: readonly StoreId.Message[];
    turns?: number;
    writtenOn?: WrittenOnByMessage;
  } = {},
): TranscriptFeed {
  const end =
    before === undefined
      ? messages.length
      : messages.findIndex((message) => message.id === before);
  const upTo = end === -1 ? messages.length : end;
  const start = pageStart(messages, { through, turns, upTo });
  let olderTurns = 0;
  for (const message of messages.slice(0, start)) {
    if (
      opensTurn(message) &&
      (sessionId === undefined || message.metadata.sessionId === sessionId)
    ) {
      olderTurns++;
    }
  }
  const changes = instructionsChanges(messages, chatId);
  return {
    hasOlder: start > 0,
    messages: messages.slice(start, upTo).flatMap((message) => {
      const light = transcriptMessage(message, {
        instructionsChanges: changes.get(message.id),
        writtenOn: writtenOn?.get(message.id),
      });
      return light ? [light] : [];
    }),
    olderTurns,
  };
}

/**
 * `feed` down to the page a reader is first sent, its last `TURNS_PER_PAGE`
 * turns and as many more as it takes to have `through`, with the turns it
 * drops counted above it as `lastTurnsOf` counts them for `sessionId`. The same
 * object when it holds no more than that.
 */
export function lastPageOf(
  feed: TranscriptFeed,
  sessionId: StoreId.Session,
  through: readonly StoreId.Message[] = [],
): TranscriptFeed {
  const start = pageStart(feed.messages, { through });
  if (start === 0) {
    return feed;
  }
  const dropped = feed.messages.slice(0, start);
  return {
    ...feed,
    hasOlder: true,
    messages: feed.messages.slice(start),
    olderTurns:
      feed.olderTurns +
      dropped.filter(
        (message) =>
          opensTurn(message) && message.metadata.sessionId === sessionId,
      ).length,
  };
}

/**
 * Keeps what a reader was last sent of a session, and says what moved in
 * messages that changed. Holds only those messages' light forms, so following
 * a session costs what its changes cost.
 */
export class TranscriptProjection {
  private readonly sent = new Map<StoreId.Message, TranscriptMessage>();

  private personFiles: PersonFilesReader | undefined;

  /**
   * `sessionId` is the session read, whose own turns the first page counts
   * above it, `chatId` its chat, without which no file is known to be the
   * person's, and `through` messages the first page reaches back to.
   */
  constructor(
    private readonly sessionId?: StoreId.Session,
    private readonly chatId?: ChatId,
    private readonly through: readonly StoreId.Message[] = [],
  ) {}

  /** The first thing a reader is sent. */
  reset(
    messages: readonly SessionMessage.WithParts[],
    writtenOn?: WrittenOnByMessage,
  ): TranscriptFeedEvent {
    const feed = lastTurnsOf(messages, {
      chatId: this.chatId,
      sessionId: this.sessionId,
      through: this.through,
      writtenOn,
    });
    this.sent.clear();
    for (const message of feed.messages) {
      this.sent.set(message.id, message);
    }
    this.personFiles = this.chatId && new PersonFilesReader(this.chatId);
    this.personFiles?.read(messages);
    return {
      kind: "reset",
      ...feed,
      ...(this.personFiles && { personFiles: this.personFiles.current }),
    };
  }

  /**
   * What moved, given what `touched` holds now (`changed`) and which are gone.
   * Nothing when none of it shows. `ids` is the session's order, for
   * messages not sent yet (`isNew`). `instructions` is what each message of
   * the whole session brought of changed instructions, given when one the
   * person or the app sent came, moved or went. It can change what an earlier
   * message says, whose turn's notes come after it. Without it, each message
   * keeps what it had.
   */
  update({
    changed,
    ids = [],
    instructions,
    removed,
    writtenOn,
  }: {
    changed: readonly SessionMessage.WithParts[];
    ids?: readonly StoreId.Message[];
    instructions?: InstructionsChangesByMessage | undefined;
    removed: readonly StoreId.Message[];
    writtenOn?: WrittenOnByMessage;
  }): TranscriptFeedEvent | undefined {
    const patches: PartPatch[] = [];
    const upserted: TranscriptMessage[] = [];
    const added = new Set(
      changed.map(({ id }) => id).filter((id) => this.isNew(id)),
    );
    for (const message of changed) {
      const next = transcriptMessage(message, {
        instructionsChanges: instructions
          ? instructions.get(message.id)
          : instructionsChangesOf(this.sent.get(message.id)),
        writtenOn: writtenOn?.get(message.id),
      });
      if (!next) {
        continue;
      }
      const moved = whatMoved(this.sent.get(next.id), next);
      if (moved === "whole") {
        upserted.push(next);
      } else {
        patches.push(...moved);
      }
      this.sent.set(next.id, next);
    }
    for (const id of removed) {
      this.sent.delete(id);
    }
    if (instructions) {
      for (const [id, message] of this.sent) {
        const found = instructions.get(id);
        if (
          message.role === "user" &&
          !isEqual(message.instructionsChanges, found)
        ) {
          const { instructionsChanges: _was, ...rest } = message;
          const next = {
            ...rest,
            ...(found && { instructionsChanges: found }),
          };
          upserted.push(next);
          this.sent.set(id, next);
        }
      }
    }
    const personFiles = this.personFiles?.read(changed)
      ? this.personFiles.current
      : undefined;
    if (
      upserted.length === 0 &&
      patches.length === 0 &&
      removed.length === 0 &&
      !personFiles
    ) {
      return undefined;
    }
    const order = ids.filter((id) => this.sent.has(id));
    const isOutOfPlace = order.some((id, index) => {
      const next = order[index + 1];
      return (
        next !== undefined && next < id && (added.has(id) || added.has(next))
      );
    });
    return {
      kind: "change",
      ...(isOutOfPlace ? { order } : {}),
      patches,
      ...(personFiles && { personFiles }),
      removed: [...removed],
      upserted,
    };
  }

  /** Whether the reader has not been sent a message yet. */
  isNew(id: StoreId.Message): boolean {
    return !this.sent.has(id);
  }
}

/**
 * The patches from one message to the next, or `whole` where patches cannot say
 * it. A patch finds its part by id and type, so a part that became another kind,
 * as a call's step does when its card lands, has to go out with its message.
 */
function whatMoved(
  previous: TranscriptMessage | undefined,
  next: TranscriptMessage,
): "whole" | PartPatch[] {
  if (
    !previous ||
    previous.parts.length > next.parts.length ||
    !isEqual(previous.metadata, next.metadata) ||
    !isEqual(writtenOnOf(previous), writtenOnOf(next)) ||
    !isEqual(instructionsChangesOf(previous), instructionsChangesOf(next))
  ) {
    return "whole";
  }
  const patches: PartPatch[] = [];
  for (const [index, part] of next.parts.entries()) {
    const before = previous.parts[index];
    if (
      before &&
      (before.metadata.id !== part.metadata.id || before.type !== part.type)
    ) {
      return "whole";
    }
    if (before === undefined) {
      patches.push({ kind: "part", messageId: next.id, part });
    } else if (
      before.type === "text" &&
      part.type === "text" &&
      before.state === part.state &&
      isEqual(before.metadata, part.metadata) &&
      part.text.startsWith(before.text)
    ) {
      if (part.text.length > before.text.length) {
        patches.push({
          kind: "append",
          messageId: next.id,
          partId: part.metadata.id,
          text: part.text.slice(before.text.length),
        });
      }
    } else if (!isEqual(before, part)) {
      patches.push({ kind: "part", messageId: next.id, part });
    }
  }
  return patches;
}

function writtenOnOf(message: TranscriptMessage): WrittenOn | undefined {
  return message.role === "user" ? message.writtenOn : undefined;
}

function instructionsChangesOf(
  message: TranscriptMessage | undefined,
): InstructionsChange[] | undefined {
  return message?.role === "user" ? message.instructionsChanges : undefined;
}

/**
 * Applies what the feed sent to what the reader holds. A message and part that
 * did not move stay the same objects, so what is drawn from them need not be
 * drawn again. With `keepAbove`, a reset whose first message the reader holds
 * keeps the messages held above it, the earlier pages it read.
 */
export function applyFeedEvent(
  current: TranscriptFeed | undefined,
  event: TranscriptFeedEvent,
  { keepAbove = false }: { keepAbove?: boolean } = {},
): TranscriptFeed {
  if (event.kind === "reset") {
    // Coming back to a chat draws what the query held, and then this arrives.
    // What has not moved keeps its object, so it is not all drawn a second time.
    const held = new Map(current?.messages.map((one) => [one.id, one]));
    const personFiles = isEqual(current?.personFiles, event.personFiles)
      ? current?.personFiles
      : event.personFiles;
    const first = event.messages[0]?.id;
    const at = keepAbove
      ? (current?.messages.findIndex((one) => one.id === first) ?? -1)
      : -1;
    const above = current && at > 0 ? current : undefined;
    return {
      hasOlder: above ? above.hasOlder : event.hasOlder,
      messages: [
        ...(above ? above.messages.slice(0, at) : []),
        ...event.messages.map((message) => {
          const before = held.get(message.id);
          return before && isEqual(before, message) ? before : message;
        }),
      ],
      olderTurns: above ? above.olderTurns : event.olderTurns,
      ...(personFiles && { personFiles }),
    };
  }
  const removed = new Set(event.removed);
  const upserts = new Map(
    event.upserted.map((message) => [message.id, message]),
  );
  const patchesOf = new Map<StoreId.Message, PartPatch[]>();
  for (const patch of event.patches) {
    patchesOf.set(patch.messageId, [
      ...(patchesOf.get(patch.messageId) ?? []),
      patch,
    ]);
  }
  const first = current?.messages[0]?.id;
  const messages: TranscriptMessage[] = (current?.messages ?? []).flatMap(
    (message) => {
      if (removed.has(message.id)) {
        return [];
      }
      const whole = upserts.get(message.id);
      upserts.delete(message.id);
      const patches = patchesOf.get(message.id);
      return [whole ?? (patches ? patched(message, patches) : message)];
    },
  );
  const personFiles = event.personFiles ?? current?.personFiles;
  // New messages arrive in id order, which is the session's order. One above
  // what the reader holds is an earlier page it has not asked for.
  for (const message of upserts.values()) {
    if (first !== undefined && message.id < first) {
      continue;
    }
    const at = messages.findIndex((other) => other.id > message.id);
    if (at === -1) {
      messages.push(message);
    } else {
      messages.splice(at, 0, message);
    }
  }
  return {
    hasOlder: current?.hasOlder ?? false,
    messages: event.order ? inOrder(messages, event.order) : messages,
    olderTurns: current?.olderTurns ?? 0,
    ...(personFiles && { personFiles }),
  };
}

/** Messages in the order given; one it does not name stays after the one it follows. */
function inOrder(
  messages: readonly TranscriptMessage[],
  order: readonly StoreId.Message[],
): TranscriptMessage[] {
  const places = new Map(order.map((id, index) => [id, index]));
  let last = -1;
  return messages
    .map((message) => {
      last = places.get(message.id) ?? last;
      return { message, place: last };
    })
    .toSorted((a, b) => a.place - b.place)
    .map(({ message }) => message);
}

/**
 * Earlier turns, put above what the reader holds. A message the reader holds
 * already stays where it is, so a page that arrives twice adds nothing.
 */
export function applyOlder(
  current: TranscriptFeed | undefined,
  older: TranscriptFeed,
): TranscriptFeed {
  const held = new Set(current?.messages.map((message) => message.id));
  return {
    ...current,
    hasOlder: older.hasOlder,
    messages: [
      ...older.messages.filter((message) => !held.has(message.id)),
      ...(current?.messages ?? []),
    ],
    olderTurns: older.olderTurns,
  };
}

function patched(
  message: TranscriptMessage,
  patches: readonly PartPatch[],
): TranscriptMessage {
  const parts = [...message.parts];
  for (const patch of patches) {
    if (patch.kind === "part") {
      // A call a card reads whole is a step and its part, under one id.
      const at = parts.findIndex(
        (part) =>
          part.metadata.id === patch.part.metadata.id &&
          part.type === patch.part.type,
      );
      if (at === -1) {
        parts.push(patch.part);
      } else {
        parts[at] = patch.part;
      }
    } else {
      const at = parts.findIndex((part) => part.metadata.id === patch.partId);
      const part = parts[at];
      if (part?.type === "text") {
        parts[at] = { ...part, text: part.text + patch.text };
      }
    }
  }
  return { ...message, parts };
}
