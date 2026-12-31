import {
  fetchAISDKModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { generateText } from "ai";

import { aiGatewayFetch } from "../../logic/ai-gateway-fetch";
import {
  REPLY_CHECK_INSTRUCTIONS,
  replyCheckPrompt,
} from "../../model-text/request/reply-check-instructions";
import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { activityTelemetry, connectionFor } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "../llm-token-limits";
import { type ModelAccess } from "../model-access/model-access";
import { report } from "../reporter";
import { type TabHost } from "../tab-host";
import { isTypedByUser } from "../typed-by-user";
import { withoutInlineThinking } from "../without-inline-thinking";
import { type WorkspaceServices } from "../workspace-services";
import { openAsks } from "./open-asks";
import { lastAssistantTextIn } from "./reply-excerpt";
import { whileReplyChecked } from "./reply-under-check";

/** How long the check may take, a notification held until it answers. */
const CHECK_TIMEOUT_MS = 15_000;

/** How many of the person's messages the check reads, and how much of each. */
const MESSAGES_READ = 4;
const MESSAGE_MAX = 600;

/** How much of the reply the check reads, its end kept. */
const REPLY_MAX = 2000;

/** The longest question kept: past this it is not one a row shows. */
const QUESTION_MAX = 120;

/** Each chat's last checked reply, so everything that asks about it shares one call. */
const checks = new Map<
  ChatId,
  { question: Promise<string | undefined>; reply: StoreId.Message }
>();

/** The check of the chat's last checked reply, for evals to read; none before one started. */
export function lastReplyCheck(chatId: ChatId) {
  return checks.get(chatId);
}

/**
 * What the check reads of a session that finished a turn, or none when there
 * is nothing to ask of it: the reply failed or has no words, or answers a
 * scheduled run, which has a check of its own (`scheduledRunEnd`).
 */
function replyCheckInput(messages: SessionMessage.WithParts[]):
  | undefined
  | {
      message: SessionMessage.AssistantWithParts;
      reply: string;
      said: string[];
    } {
  // The session's context messages are in the list too, after the reply.
  const message = messages.findLast(
    (each) => each.role === "user" || each.role === "assistant",
  );
  if (message?.role !== "assistant" || message.metadata.error !== undefined) {
    return undefined;
  }
  const opener = messages.findLast((each) => each.role === "user");
  if (opener?.parts.some((part) => part.type === "data-scheduledRun")) {
    return undefined;
  }
  const reply = lastAssistantTextIn(messages);
  const said = messages
    .filter((each) => each.role === "user" && isTypedByUser(each))
    .map((each) =>
      each.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
        .trim(),
    )
    .filter((words) => words !== "")
    .slice(-MESSAGES_READ)
    .map((words) => words.slice(0, MESSAGE_MAX));
  return reply === undefined || said.length === 0
    ? undefined
    : { message, reply: reply.slice(-REPLY_MAX), said };
}

/** The question a check's answer ends on, or none when it says nothing waits. */
export function questionFrom(answer: string): string | undefined {
  const last = withoutInlineThinking(answer).trim().split("\n").at(-1) ?? "";
  return questionLine(/^\W*WAITING\W+(.+)$/.exec(last)?.[1] ?? "");
}

/** What a check says the person is asked, as a row shows it; none where it is too long for one. */
export function questionLine(words: string): string | undefined {
  const line = stripMarkdown(words)
    .trim()
    .replaceAll(/^["'“”‘’`<]+|["'“”‘’`>]+$/g, "");
  return line !== "" && line.length <= QUESTION_MAX ? line : undefined;
}

/**
 * The question the chat's last reply put to the person in its own words, with
 * the work they asked for waiting on the answer: none for an offer of more,
 * for a reply that asks nothing, while a card already says the chat waits, or
 * for a chat the person has in front of them. Asked of the model the reply
 * ran on, once per reply, and saved on it (`data-replyQuestion`).
 */
export async function replyQuestion({
  id: chatId,
  models,
  sessionId,
  tabHost,
}: {
  id: ChatId;
  models: ModelAccess;
  sessionId: StoreId.Session;
  tabHost: Pick<TabHost, "isChatInFront">;
}): Promise<string | undefined> {
  if (
    (await tabHost.isChatInFront?.(chatId)) === true ||
    (await openAsks(chatId)).length > 0
  ) {
    return undefined;
  }
  const transcript = await ChatReads.transcript({ chatId, sessionId });
  const input = transcript.isOk()
    ? replyCheckInput(transcript.value)
    : undefined;
  if (!input) {
    return undefined;
  }
  const checked = checks.get(chatId);
  if (checked?.reply === input.message.id) {
    return checked.question;
  }
  const question = checkReply({ chatId, input, models, sessionId }).catch(
    (error: unknown) => {
      if (error instanceof Error && error.name === "TimeoutError") {
        console.info(
          `[reply-check] ${chatId} was not checked for a question: the model took too long`,
        );
        return undefined;
      }
      report(error, { area: "reply-check" });
      return undefined;
    },
  );
  checks.set(chatId, { question, reply: input.message.id });
  return question;
}

async function checkReply({
  chatId,
  input: { message, reply, said },
  models,
  sessionId,
}: {
  chatId: ChatId;
  input: NonNullable<ReturnType<typeof replyCheckInput>>;
  models: ModelAccess;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const model = message.metadata.aiGatewayModel;
  if (!model) {
    return undefined;
  }
  const configs = models.getAIProviderConfigs();
  const aiSDKModel = await fetchAISDKModel({
    captureException: report,
    configs,
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI: model.uri,
    gatewayFetch: aiGatewayFetch,
  });
  if (!aiSDKModel.ok) {
    return undefined;
  }
  const result = await generateText({
    abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    instructions: REPLY_CHECK_INSTRUCTIONS,
    maxOutputTokens: SHORT_ANSWER_MAX_OUTPUT_TOKENS,
    model: aiSDKModel.value,
    prompt: replyCheckPrompt({ reply, said }),
    providerOptions: providerOptionsForModel(aiSDKModel.value, {
      effort: "low",
      reasoning: model.reasoning,
    }),
    telemetry: activityTelemetry({
      chatId,
      connection: connectionFor(configs, model.params.providerConfigId),
      purpose: "reply-check",
      sessionId,
    }),
  });
  const question = questionFrom(result.text);
  if (question === undefined) {
    return undefined;
  }
  await saveReplyQuestion({
    chatId,
    messageId: message.id,
    question,
    sessionId,
  });
  return question;
}

/** Keeps what a reply asks the person on it, which has the chat read as waiting until they open it. */
export async function saveReplyQuestion({
  chatId,
  messageId,
  question,
  sessionId,
}: {
  chatId: ChatId;
  messageId: StoreId.Message;
  question: string;
  sessionId: StoreId.Session;
}): Promise<void> {
  const saved = await ChatWrites.savePart(
    {
      data: { question },
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-replyQuestion",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
}

/**
 * Checks each chat's reply as the chat settles, so a chat whose reply waits on
 * the person reads as waiting until they open it (`chatStatusOf`). Not after a
 * stop, which they know of.
 */
export function startReplyChecks({ models, tabHost }: WorkspaceServices): void {
  publisher.subscribe("chat.settled", ({ by, id, sessionId }) => {
    if (by === undefined) {
      void whileReplyChecked(id, () =>
        replyQuestion({ id, models, sessionId, tabHost }),
      ).catch((error: unknown) => {
        report(error, { area: "reply-check" });
      });
    }
  });
}
