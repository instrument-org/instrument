import {
  type AIGatewayModel,
  fetchAISDKModel,
} from "@instrument-org/ai-gateway";
import {
  APP_NAME,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import {
  generateText,
  type LanguageModelUsage,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { mapValues } from "radashi";

import { instrumentAgent } from "../../agents/instrument";
import { aiGatewayFetch } from "../../logic/ai-gateway-fetch";
import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { activityTelemetry, connectionFor } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { prepareModelMessages, TRANSIENT } from "../prepare-model-messages";
import { turnRequest } from "../turn-request";
import { isAnthropic } from "../is-anthropic";
import { runningDevicesFolder } from "../local-records/held-copies";
import { hasUnsentPrompt } from "../prompt-card";
import { sessionOfChat } from "../record-folders";
import { workspaceHasPhone } from "../records/device-file";
import { report } from "../reporter";
import { isTypedByUser } from "../typed-by-user";
import { type Chat, chatIsWorking } from "./chats";
import { suggestsNextMessage } from "../settings/suggest-next-message";
import { withoutInlineThinking } from "../without-inline-thinking";
import { openAsksUntil } from "./open-asks";
import { type WorkspaceServices } from "../workspace-services";
import { type Workspace } from "../workspace";

/**
 * The instruction the suggestions are asked with, after the chat's own
 * conversation: up to three messages the person might send next, or nothing.
 */
const NEXT_MESSAGE_INSTRUCTION = `This message is from ${APP_NAME}, not the person, and they will not see it. Don't reply to them or use any tool.

Suggest what the person might send next: usually one message, three at most, one per line, the likeliest first. They appear under the agent's reply, and the person sends one with a press.

Predict what they would type next, in their own words. The test for each line: would they think "I was just about to type that"?

- Start from one line, the message they'd most likely send. Stop there unless another clears the same test.
- Add a second or third only for a different thing they'd just as plainly want, never the same idea reworded, a variation on the first ("as a Word doc"), or a way to start over.
- Fewer is always fine. One good line beats three with a filler.

- Write it as the person, to the agent. Never in the agent's voice ("Let me…", "I'll…").
- Specific beats generic: "Summarize the two you found" beats "Continue".
- When the agent offered options, suggest the ones the person would most likely take, in their words.
- When the agent asked whether to do something ("Want me to save it as a file?"), give only the answer they would most likely give: "Yes, save it".
- Never thanks, praise or approval alone ("Looks great, thanks", "Perfect"): a suggestion asks for something.
- A question is fine when it's the obvious next thing to ask about the answer they just got.
- Only what follows from what they asked for. No new ideas, no upselling, and nothing that takes their work somewhere they didn't mention (publishing, sharing, another app).
- Never suggest deleting, sending, buying, posting, or anything else that can't be undone, unless the person already said they want it done.
- 2 to 10 words each. Match how the person writes: their casing, punctuation and tone.

Answer with exactly NONE only when:
- the agent's last message asks something only the person can answer, even in passing ("How's the new phone?", "Which city?"), or is waiting on a card (a permission, a sign-in, a choice): they answer that themselves;
- something failed or the agent is still working;
- the person just said thanks or goodbye;
- it touches something sensitive: passwords or keys, a security incident, harm to anyone, health, or someone's private life.

Otherwise suggest the follow-up they would most likely ask for next. When the work is clearly done and nothing plainly follows, answer NONE.

Reply with only the lines or NONE: no numbering, bullets, quotes or explanation. Start each line with "> ".`;

/** Room for a low-effort model's thinking and the suggestions after it. */
const SUGGESTION_MAX_OUTPUT_TOKENS = 1024;

/** The longest suggestion kept: past this it is not a line a row shows. */
const SUGGESTION_MAX_CHARS = 120;

/** The most suggestions shown under a reply. */
const SUGGESTIONS_MAX = 3;

/** The messages suggested for a chat, and the reply they follow. */
export interface NextMessages {
  /** The id of the reply they follow, the chat's last when they were made. */
  after: StoreId.Message;
  /** Up to `SUGGESTIONS_MAX` of them, likeliest first. */
  messages: readonly string[];
}

/**
 * What this computer suggested each chat's person send next, and when the
 * newest message it was made from was written, in ms.
 */
const suggestions = new Map<ChatId, NextMessages & { newestAt: number }>();

/** Each chat's latest settle, so an ask a later settle overtook says nothing. */
const latestSettle = new Map<ChatId, symbol>();

/** What each chat's last ask answered and what it cost, for evals to read. */
const asked = new Map<
  ChatId,
  { answer: string; suggestions: readonly string[]; usage: LanguageModelUsage }
>();

/**
 * How many windows show each chat's box, by the suggestion streams open on
 * it; `EVERY_CHAT` counts one that shows them all.
 */
const watchers = new Map<ChatId | typeof EVERY_CHAT, number>();
const EVERY_CHAT = Symbol("every chat");

/**
 * Counts a window showing the chat's box (every chat's, with none named, as
 * an eval stands in for one) until the returned call takes it away. A chat
 * no window shows is asked for only where a phone uses the workspace, which
 * may show it: elsewhere its suggestion would go unseen.
 */
export function watchNextMessage(chatId?: ChatId): () => void {
  const key = chatId ?? EVERY_CHAT;
  watchers.set(key, (watchers.get(key) ?? 0) + 1);
  return () => {
    const left = (watchers.get(key) ?? 1) - 1;
    if (left > 0) {
      watchers.set(key, left);
    } else {
      watchers.delete(key);
    }
  };
}

function watched(chatId: ChatId): boolean {
  return watchers.has(chatId) || watchers.has(EVERY_CHAT);
}

/** Whether anyone may see the chat's suggestions: in a window here, or on a phone. */
async function maySeeSuggestions(chatId: ChatId): Promise<boolean> {
  return (
    watched(chatId) ||
    (await workspaceHasPhone(runningDevicesFolder().devicesDir))
  );
}

/** What the chat's last ask for a next message answered, and its usage; none before one finished. */
export function lastNextMessageAsk(chatId: ChatId) {
  return asked.get(chatId);
}

/**
 * The suggestions standing for the chat, or none once it is working again or
 * its conversation has gone on: a message sent, or anything of its started,
 * ends the moment they were for. A turn another computer runs is no work
 * here, and shows only in the records.
 */
export async function chatNextMessages(
  workspace: Workspace,
  chatId: ChatId,
): Promise<readonly string[]> {
  const standing = suggestions.get(chatId);
  if (!standing || !suggestsNextMessage()) {
    return [];
  }
  if (
    (await chatIsWorking(workspace, chatId)) ||
    (await hasGoneOnFrom(standing.after, chatId))
  ) {
    // Ones a turn has settled on meanwhile are not these.
    if (suggestions.get(chatId) === standing) {
      suggestions.delete(chatId);
    }
    return [];
  }
  return standing.messages;
}

/** Whether a chat has another reply, or a message from the person, after this one. No, where it can't be read. */
async function hasGoneOnFrom(
  reply: StoreId.Message,
  chatId: ChatId,
): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  const transcript =
    sessionId && (await ChatReads.transcript({ chatId, sessionId }));
  if (!transcript?.isOk()) {
    return false;
  }
  const newest = transcript.value.findLast(
    (message) =>
      message.role === "assistant" ||
      (message.role === "user" && isTypedByUser(message)),
  );
  return newest?.id !== reply;
}

/**
 * The suggestions standing for a chat as its row has it, for the row another
 * device reads (`chat-list-file.ts`): none while it works, once the person
 * has written since, or with the setting off.
 */
export function nextMessagesOfRow({
  id,
  lastUserMessageAt,
  working,
}: Pick<Chat, "id" | "lastUserMessageAt" | "working">):
  | NextMessages
  | undefined {
  const standing = suggestions.get(id);
  if (
    !standing ||
    working ||
    lastUserMessageAt > standing.newestAt ||
    !suggestsNextMessage()
  ) {
    return undefined;
  }
  return { after: standing.after, messages: standing.messages };
}

/**
 * Whether a suggestion can ask at low effort and still read the turn's cache.
 * Anthropic's API drops the cached messages when the effort changes, keeping
 * only the system prompt and tools; a Claude account asks through Claude
 * Code, and other providers key their cache on the prompt alone.
 */
export function effortKeepsCache(model: AIGatewayModel.Type) {
  return (
    !isAnthropic(model) ||
    model.params.provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type
  );
}

/**
 * Logs why a settled chat shows no suggestions, so a run of turns without any
 * can be told apart from one the model answered with none.
 */
function noteNoSuggestions(chatId: ChatId, why: string) {
  console.info(`[next-message] ${chatId} shows no suggestions: ${why}`);
}

/**
 * Suggests the person's next messages each time a chat settles, on the model
 * its last reply ran on and with that reply's own request as the prefix, so
 * the provider's cache serves all of it but the instruction. Nothing is
 * asked when the person stopped the turn, a card or question waits on them,
 * the reply holds a prompt card not yet sent, or the reply failed; the model answers nothing when no next message is
 * plain. Kept in memory on this computer, as what it shows at the moment, and
 * written into its `chat-list.json` for a phone (`nextMessagesOfRow`).
 */
export function startNextMessageSuggestions(services: WorkspaceServices): void {
  // Turned off, the standing suggestions go; on again, they are back.
  void (async () => {
    for await (const _ of publisher.subscribe("setting.changed")) {
      for (const id of suggestions.keys()) {
        publisher.publish("chat.nextMessage", { id });
      }
    }
  })();
  void (async () => {
    for await (const settle of publisher.subscribe("chat.settled")) {
      const token = Symbol(settle.id);
      latestSettle.set(settle.id, token);
      // Whatever stood was for the turn before this one, asked for or not.
      if (suggestions.delete(settle.id)) {
        publisher.publish("chat.nextMessage", { id: settle.id });
      }
      if (!suggestsNextMessage()) {
        continue;
      }
      if (settle.by !== undefined) {
        noteNoSuggestions(settle.id, "the turn was stopped");
        continue;
      }
      // Not awaited: one chat's call never holds another's.
      void suggestOnSettle(settle, token, services).catch((error: unknown) => {
        if (error instanceof Error && error.name === "TimeoutError") {
          noteNoSuggestions(settle.id, "the model took too long");
          return;
        }
        report(error, { area: "next-message" });
      });
    }
  })();
}

async function suggestOnSettle(
  {
    id: chatId,
    sessionId,
  }: {
    id: ChatId;
    sessionId: StoreId.Session;
  },
  token: symbol,
  services: WorkspaceServices,
): Promise<void> {
  if (!(await maySeeSuggestions(chatId))) {
    noteNoSuggestions(chatId, "no window shows the chat, and no phone does");
    return;
  }
  if ((await openAsksUntil(chatId)).asks.length > 0) {
    noteNoSuggestions(chatId, "a card or question waits on the person");
    return;
  }
  const transcript = await ChatReads.transcript({ chatId, sessionId });
  if (transcript.isErr()) {
    noteNoSuggestions(chatId, "its transcript could not be read");
    return;
  }
  const reply = transcript.value.findLast(
    (message): message is SessionMessage.AssistantWithParts =>
      message.role === "assistant",
  );
  const model = reply?.metadata.aiGatewayModel;
  if (!reply || !model || reply.metadata.error !== undefined) {
    noteNoSuggestions(chatId, "the reply failed");
    return;
  }
  // Its Send starts the chat, which the agent can't do when asked to.
  if (
    reply.parts.some((part) => part.type === "text" && hasUnsentPrompt(part))
  ) {
    noteNoSuggestions(chatId, "a prompt card waits on the person");
    return;
  }
  const signal = AbortSignal.timeout(30_000);
  const messages = await prepareModelMessages({
    agent: instrumentAgent,
    chatId,
    model,
    // A request about to roll over or clear is one the cache no longer
    // serves, and recording either is the next turn's to do.
    readOnly: true,
    services,
    sessionId,
    signal,
  });
  if (messages.isErr()) {
    noteNoSuggestions(chatId, "its messages could not be prepared");
    return;
  }
  const { models } = services;
  const aiSDKModel = await fetchAISDKModel({
    captureException: report,
    configs: models.getAIProviderConfigs(),
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI: model.uri,
    gatewayFetch: aiGatewayFetch,
  });
  if (!aiSDKModel.ok) {
    noteNoSuggestions(chatId, "its model is not available");
    return;
  }
  // The turn's own tools, as definitions: they open the prefix the cache
  // is keyed on, and nothing here runs one.
  const tools: ToolSet = {};
  for (const tool of await instrumentAgent.getTools()) {
    tools[tool.name as string] = await tool.aiSDKTool({ chatId, model });
  }
  // The turn's own request, so its cache serves all but the instruction,
  // asked beside the chat so the answer is never part of it. Anthropic's
  // API keeps cached messages only for a request at the same effort, so a
  // Claude model it serves asks at the turn's; elsewhere, low.
  const request = await turnRequest({
    aiSDKModel: aiSDKModel.value,
    aside: true,
    chatId,
    effort: effortKeepsCache(model) ? "low" : undefined,
    model,
    sessionId,
    tools,
  });
  const result = await generateText({
    abortSignal: signal,
    allowSystemInMessages: true,
    headers: request.headers,
    maxOutputTokens: SUGGESTION_MAX_OUTPUT_TOKENS,
    messages: [
      ...messages.value,
      {
        content: NEXT_MESSAGE_INSTRUCTION,
        providerOptions: TRANSIENT,
        role: "user",
      } satisfies ModelMessage,
    ],
    model: aiSDKModel.value,
    providerOptions: request.providerOptions,
    telemetry: activityTelemetry({
      chatId,
      connection: connectionFor(
        models.getAIProviderConfigs(),
        model.params.providerConfigId,
      ),
      purpose: "next-message",
      sessionId,
    }),
    tools: mapValues(
      request.tools,
      ({ execute: _execute, ...definition }) => definition,
    ),
  });
  const lines = suggestionsFrom(result.text);
  asked.set(chatId, {
    answer: result.text,
    suggestions: lines,
    usage: result.totalUsage,
  });
  // A turn that started while the model answered, or a later settle, has
  // moved past the reply this was for.
  if (lines.length === 0) {
    noteNoSuggestions(
      chatId,
      result.text.trim() === "NONE"
        ? "the model answered NONE"
        : "the model's answer had no suggestion to keep",
    );
    return;
  }
  if (
    (await chatIsWorking(services.workspace, chatId)) ||
    latestSettle.get(chatId) !== token
  ) {
    noteNoSuggestions(chatId, "a later turn overtook them");
    return;
  }
  suggestions.set(chatId, {
    after: reply.id,
    messages: lines,
    newestAt: Math.max(
      ...transcript.value.map(({ metadata }) => metadata.createdAt.getTime()),
    ),
  });
  publisher.publish("chat.nextMessage", { id: chatId });
}

/**
 * The messages a model's answer suggests, likeliest first: the lines it
 * marked with `>`, so a remark beside them is never one, in any language.
 * One too long for a row to show, one with no word in it, one already given
 * and a marked NONE are left out, and quotes around one are taken off.
 */
export function suggestionsFrom(answer: string): string[] {
  const said: string[] = [];
  for (const [, line = ""] of withoutInlineThinking(answer).matchAll(
    /^[ \t]*>(.*)$/gm,
  )) {
    const suggestion = line
      .trim()
      .replaceAll(/^["'“”‘’`]+|["'“”‘’`]+$/g, "")
      .trim();
    if (
      suggestion.length <= SUGGESTION_MAX_CHARS &&
      /[\p{L}\p{N}]/u.test(suggestion) &&
      suggestion !== "NONE" &&
      !said.some((kept) => kept.toLowerCase() === suggestion.toLowerCase())
    ) {
      said.push(suggestion);
    }
  }
  return said.slice(0, SUGGESTIONS_MAX);
}
