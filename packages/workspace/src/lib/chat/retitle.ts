import { fetchModel } from "@instrument-org/ai-gateway";

import { publisher } from "../../rpc/publisher";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isUntitledChatSessionTitle } from "../generate-session-title";
import { truncateAtWordBoundary } from "../sanitize-model-text";
import { ChatReads } from "../chat-reads";
import { chatModelURI } from "../chat-settings";
import { updateSessionTitle } from "../update-session-title";
import { report } from "../reporter";
import { nameChat } from "./chat-name";
import { settleChatTitle } from "./chats";
import { lastAssistantTextIn } from "./reply-excerpt";
import { textForMessage } from "../text-for-message";
import { type ChatId } from "../../schemas/chat-id";
import { type WorkspaceServices } from "../workspace-services";
import { type Workspace } from "../workspace";
import { type ModelAccess } from "../model-access/model-access";

/** How much of the latest reply the title call reads. */
const REPLY_MAX = 600;

/** How many of the person's later messages the title call reads, newest kept. */
const LATER_MESSAGES = 3;

/** How much of each later message the title call reads. */
const LATER_MESSAGE_MAX = 300;

/**
 * How many of the person's messages a named chat's settle retitle gets to
 * succeed in, counting the opening one, before the title it has is settled
 * as it is. A chat still on its placeholder is not settled this way: see
 * {@link retitleOnSettle}.
 */
const TITLE_TRIES = 3;

/**
 * The person's latest message in each chat still on its placeholder when a
 * settle last tried to name it. Such a chat is tried again only once they
 * have said something since, so a greeting costs at most one title call per
 * message they send, and a task waking the chat costs none. Kept in memory:
 * after a restart a chat gets one more try, on its next settle.
 */
const triedThrough = new Map<ChatId, string>();

/**
 * Names a chat again from its root, what the person said since and its
 * latest reply, and says what it is called now: the new title, the one it
 * already had when the call agreed with it, or nothing when the chat has no reply to be named from or no
 * model to ask. `keep` asks the call to hold on to an agent-given title
 * unless the subject has moved; without it, as on the user's own ask, the
 * call names the chat afresh.
 */
export async function retitleChat({
  id,
  keep = false,
  models,
  sessionId,
  workspace,
}: {
  id: ChatId;
  keep?: boolean;
  models: ModelAccess;
  sessionId: StoreId.Session;
  workspace: Workspace;
}): Promise<string | undefined> {
  const messages = await ChatReads.transcript({ chatId: id, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  const root = messages.value.find(isRoot);
  const laterMessages = messages.value
    .filter((message) => message !== root && isRoot(message))
    .slice(-LATER_MESSAGES)
    .map((message) =>
      truncateAtWordBoundary(textForMessage(message).trim(), LATER_MESSAGE_MAX),
    );
  // Cut plainly: the note-shaped cut addresses the conversation, and this
  // reply is going to the title model.
  const said = lastAssistantTextIn(messages.value);
  const reply =
    said === undefined ? undefined : truncateAtWordBoundary(said, REPLY_MAX);
  if (!root || !reply) {
    return undefined;
  }
  const session = await ChatReads.session({ chatId: id, sessionId });
  if (session.isErr()) {
    return undefined;
  }
  // A placeholder is the ask's own first words, not a name worth keeping.
  const currentTitle =
    keep && !isUntitledChatSessionTitle(session.value.title)
      ? session.value.title
      : undefined;
  const modelURI = await chatModelURI(models, id);
  if (!modelURI) {
    return undefined;
  }
  const model = await fetchModel({
    captureException: report,
    configs: models.getAIProviderConfigs(),
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
  });
  if (!model.ok) {
    return undefined;
  }
  // Cut and kept clear of every other chat's name before it is stored, so
  // the title compared, the title written and the title handed back are one
  // string, and the folder that follows it needs no number of its own.
  const title = await nameChat({
    chatId: id,
    ...(currentTitle === undefined ? {} : { currentTitle }),
    ...(laterMessages.length > 0 ? { laterMessages } : {}),
    message: root,
    model: model.value,
    reply,
    models,
    workspace,
  });
  if (title.isErr()) {
    return undefined;
  }
  const named = title.value;
  if (named === session.value.title) {
    return named;
  }
  // Replaced only while the title is still the one read above: a title that
  // landed meanwhile (the opening call finishing late) is the newer fact.
  await updateSessionTitle({
    expectedCurrentTitle: session.value.title,
    sessionId,
    chatId: id,
    title: named,
  });
  return named;
}

/**
 * Names a chat once more, when its first exchange has settled.
 *
 * The title is written from the opening message, before anything has been
 * done; by the time the chat's agent and every task it filed have stopped,
 * the work has said what it is about, so the chat is named again from the
 * root, what the person said since and the latest reply. That is the whole
 * of it: a title that kept moving would be one the user loses in the list,
 * so after the first settle that names it, or once the user has named the
 * chat themselves, only the user renames it. A chat with nothing to name
 * yet (small talk, a test) is tried again on the first settle after each
 * message the person sends, for as long as it has no name, so a real ask
 * however late in the chat still names it.
 * Heard on `chat.settled`, so a turn that leaves something of the chat's
 * still working (a hand-off, a task's report while another runs) waits for
 * the one that settles it.
 */
export function startChatRetitle({
  models,
  workspace,
}: WorkspaceServices): void {
  void (async () => {
    for await (const payload of publisher.subscribe("chat.settled")) {
      try {
        await retitleOnSettle({ ...payload, models, workspace });
      } catch (error) {
        report(error);
      }
    }
  })();
}

function isRoot(
  message: SessionMessage.WithParts,
): message is SessionMessage.UserWithParts {
  return (
    message.role === "user" &&
    message.parts.some(
      (part) => part.type === "text" && part.text.trim() !== "",
    )
  );
}

async function retitleOnSettle({
  id,
  models,
  sessionId,
  workspace,
}: {
  id: ChatId;
  models: ModelAccess;
  sessionId: StoreId.Session;
  workspace: Workspace;
}): Promise<void> {
  const chatId = id;
  const session = await ChatReads.session({ chatId, sessionId });
  if (session.isErr()) {
    return;
  }
  // A settled title is not named again.
  if (session.value.titleSettledAt) {
    return;
  }
  const asks = await asksIn(chatId, sessionId);
  const unnamed = isUntitledChatSessionTitle(session.value.title);
  const latest = asks.at(-1)?.id;
  if (unnamed) {
    if (latest === undefined || triedThrough.get(chatId) === latest) {
      return;
    }
    triedThrough.set(chatId, latest);
  }
  const title = await retitleChat({
    id: chatId,
    keep: true,
    models,
    sessionId,
    workspace,
  });
  if (title === undefined) {
    // A placeholder is never settled: the person's next message may be the
    // one that says what the chat is about.
    if (!unnamed && asks.length >= TITLE_TRIES) {
      await settleChatTitle(chatId);
    }
    return;
  }
  triedThrough.delete(chatId);
  await settleChatTitle(chatId);
}

/** The messages the person has sent the chat, oldest first. */
async function asksIn(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<SessionMessage.UserWithParts[]> {
  const messages = await ChatReads.transcript({ chatId, sessionId });
  return messages.isOk() ? messages.value.filter(isRoot) : [];
}
