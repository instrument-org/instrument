import { type AttachedItem } from "@/client/components/prompt-input";
import {
  AbsolutePathSchema,
  RelativePathSchema,
  type SessionMessage,
  type SessionMessageDataPart,
  StoreId,
  type TranscriptMessage,
  type WrittenOn,
} from "@instrument-org/workspace/client";

type Shown = SessionMessage.WithParts | TranscriptMessage;

/**
 * Words the user sent that the workspace has not handed back yet: drawn as
 * their message from the press, since storing one and hearing it back through
 * the live list is a round trip the user should not watch.
 */
export interface PendingPrompt {
  /** How the box showed each file sent with it, by the path its message names the file at. */
  files: SentFiles;
  message: SessionMessage.User & TranscriptMessage;
  /** The session's messages at the moment of sending, none of which can be this one's stored copy. */
  seen: ReadonlySet<StoreId.Message>;
}

/** What opens a chat, while the message it makes is on its way. */
export interface SentFirst {
  /** The files and folders in the box it was sent from. */
  items?: readonly AttachedItem[] | undefined;
  words: string;
}

/** The files of every message still on its way, the same map until one is sent or stored. */
export function useSendingFiles(pending: readonly PendingPrompt[]): SentFiles {
  return new Map(pending.flatMap(({ files }) => [...files]));
}

/** What a file's chip in the box shows, which the message's own goes on with. */
export type SentFiles = ReadonlyMap<
  string,
  { hostPath?: string; url?: string }
>;

export function pendingPrompt({
  change,
  items = [],
  listAnswer,
  messageAction,
  messages,
  prompt,
  sessionId,
}: {
  /** The switch of model its turn will record, drawn with it from the press. */
  change?: SessionMessageDataPart.ModelChangeDataPart;
  /** The files and folders in the box. */
  items?: readonly AttachedItem[];
  /** The list the prompt answers, which it is drawn by. */
  listAnswer?: SessionMessageDataPart.ListAnswerDataPart;
  /** The message card's button it presses, which it is drawn by. */
  messageAction?: SessionMessageDataPart.MessageActionDataPart;
  messages: readonly Shown[];
  prompt: string;
  sessionId: StoreId.Session;
}): PendingPrompt | undefined {
  // Stored trimmed, and a message with no words is not stored as a text part.
  const text = prompt.trim();
  if (!text) {
    return;
  }
  const createdAt = new Date();
  const id = StoreId.newMessageId();
  const files = items.flatMap((item) =>
    item.type === "file"
      ? [
          {
            hostPath: "path" in item ? item.path : undefined,
            item,
            // One with no place of its own is copied into the chat's as it is
            // stored, under a name not known yet.
            path:
              "path" in item
                ? AbsolutePathSchema.parse(item.path)
                : RelativePathSchema.parse(`attachments/${item.id}`),
          },
        ]
      : [],
  );
  const folders = items.flatMap((item) =>
    item.type === "folder" ? [{ path: item.path }] : [],
  );
  return {
    files: new Map(
      files.map(({ hostPath, item, path }) => [
        path,
        { ...(hostPath && { hostPath }), ...(item.url && { url: item.url }) },
      ]),
    ),
    message: {
      id,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
          },
          text,
          type: "text",
        },
        ...(listAnswer
          ? [
              {
                data: listAnswer,
                metadata: {
                  createdAt,
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId,
                },
                type: "data-listAnswer" as const,
              },
            ]
          : []),
        ...(messageAction
          ? [
              {
                data: messageAction,
                metadata: {
                  createdAt,
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId,
                },
                type: "data-messageAction" as const,
              },
            ]
          : []),
        ...(items.length > 0
          ? [
              {
                data: {
                  files: files.map(({ item, path }) => ({
                    filename: item.name,
                    filePath: path,
                    mimeType: item.mimeType,
                    modifiedAt: 0,
                    size: item.size,
                  })),
                  ...(folders.length > 0 && { folders }),
                },
                metadata: {
                  createdAt,
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId,
                },
                type: "data-attachments" as const,
              },
            ]
          : []),
        ...(change ? [switchPart(change, { createdAt, id, sessionId })] : []),
      ],
      role: "user",
      writtenOn: writtenHere(messages),
    },
    seen: new Set(messages.map((message) => message.id)),
  };
}

/**
 * This computer, as the chat's messages name it, so a message that moves the
 * chat here has its line whole from the press. In a chat with none from here
 * yet, only `here` says which computer it is.
 */
function writtenHere(messages: readonly Shown[]): WrittenOn {
  for (const message of messages) {
    if ("writtenOn" in message && message.writtenOn?.here) {
      return message.writtenOn;
    }
  }
  return { device: "", here: true, name: "This computer" };
}

function switchPart(
  data: SessionMessageDataPart.ModelChangeDataPart,
  {
    createdAt,
    id,
    sessionId,
  }: { createdAt: Date; id: StoreId.Message; sessionId: StoreId.Session },
) {
  return {
    data,
    metadata: { createdAt, id: StoreId.newPartId(), messageId: id, sessionId },
    type: "data-modelChange" as const,
  };
}

/**
 * The messages with the switch a send drew kept on its stored copy, until the
 * turn it starts records the switch there. Storing a message and starting its
 * turn are two writes, and the line would otherwise go and come back between
 * them. Anything after the message means the turn has had its say, so then
 * only what it recorded is drawn.
 */
export function withSentSwitch<T extends Shown>(
  messages: readonly T[],
  sent: PendingPrompt | undefined,
): readonly T[] {
  const last = messages.at(-1);
  const change = sent?.message.parts.find(
    (part) => part.type === "data-modelChange",
  );
  if (
    !sent ||
    !change ||
    last?.role !== "user" ||
    last.metadata.sessionId !== sent.message.metadata.sessionId ||
    sent.seen.has(last.id) ||
    textOf(last) !== textOf(sent.message) ||
    last.parts.some((part) => part.type === "data-modelChange")
  ) {
    return messages;
  }
  return [
    ...messages.slice(0, -1),
    // The same message with a part any message may have, which a spread of a
    // type parameter loses.
    { ...last, parts: [...last.parts, change] } as T,
  ];
}

const textOf = (message: Shown) =>
  message.parts.find((part) => part.type === "text")?.text;

/**
 * The stored copy of each pending prompt that has one, by the copy's id: the
 * first stored user message with its words that was not there when it was
 * sent. No stored message stands in for two, so the same words sent twice
 * wait for two.
 */
export function settledPrompts(
  pending: readonly PendingPrompt[],
  messages: readonly Shown[],
): Map<StoreId.Message, PendingPrompt> {
  const settled = new Map<StoreId.Message, PendingPrompt>();
  for (const entry of pending) {
    const text = textOf(entry.message);
    const stored = messages.find(
      (message) =>
        message.role === "user" &&
        message.metadata.sessionId === entry.message.metadata.sessionId &&
        !entry.seen.has(message.id) &&
        !settled.has(message.id) &&
        textOf(message) === text,
    );
    if (stored) {
      settled.set(stored.id, entry);
    }
  }
  return settled;
}
