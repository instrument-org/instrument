import {
  fetchAISDKModel,
  fetchModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { generateText } from "ai";

import { aiGatewayFetch } from "../../logic/ai-gateway-fetch";
import {
  RUN_CHECK_INSTRUCTIONS,
  runCheckPrompt,
} from "../../model-text/request/run-check-instructions";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { activityTelemetry, connectionFor } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { chatModelURI } from "../chat-settings";
import { planRefusalOf } from "../chat/chats";
import { openAsks } from "../chat/open-asks";
import { questionLine, saveReplyQuestion } from "../chat/reply-check";
import { lastAssistantTextIn } from "../chat/reply-excerpt";
import { videosInTheMaking } from "../chat/video-jobs";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "../llm-token-limits";
import { sessionOfChat } from "../record-folders";
import { isTypedByUser } from "../typed-by-user";
import { withoutInlineThinking } from "../without-inline-thinking";
import { report } from "../reporter";
import { type ModelAccess } from "../model-access/model-access";

/**
 * How a scheduled run ended, read from its last reply: its work finished,
 * still going on its own (a command it left running wakes it), waiting on
 * the person, or stopped short with nothing coming to wake it.
 */
export type RunVerdict = "done" | "stalled" | "waiting" | "working";

/**
 * What refused a run's model request, where asking again meets the same
 * refusal until the person does something: its content rules, a full disk, a
 * plan's failed payment, no plan, a sign-in or key that doesn't work, a chat
 * too long for the model, content the provider can't take, or a usage limit.
 */
export type RunRefusal =
  | "content"
  | "disk"
  | "payment"
  | "plan"
  | "sign-in"
  | "too-long"
  | "unsendable"
  | "usage";

/** How a scheduled run ended, and what of it the person is told. */
export interface RunEnd {
  /** Whether a run that is done has something the person asked to hear of; absent for any other. */
  hasNews?: boolean;
  /** Whether a run that stalled did as its turn could not start, so no model answered it. */
  notStarted?: true;
  /** What a run waiting on the person asks them, in a few words, where its reply asks it. */
  question?: string;
  reason: string;
  /** What refused a run that stalled, where nudging it on would be refused too. */
  refusal?: RunRefusal;
  verdict: RunVerdict;
}

/** The words a check's answer ends on. */
const ANSWERS = {
  news: { hasNews: true, verdict: "done" },
  quiet: { hasNews: false, verdict: "done" },
  stalled: { verdict: "stalled" },
  waiting: { verdict: "waiting" },
  working: { verdict: "working" },
} satisfies Record<string, Omit<RunEnd, "reason">>;

/** How long the check may take, the run held open until it answers. */
const CHECK_TIMEOUT_MS = 60_000;

/** How much of a run's last reply the check reads, its end kept. */
const REPLY_MAX = 1500;

/** How much of the schedule's instructions the check reads: their end can say what is worth telling. */
const INSTRUCTIONS_MAX = 6000;

/** How many of the person's messages the check reads, and how much of each. */
const MESSAGES_READ = 4;
const MESSAGE_MAX = 600;

/**
 * How a check's answer says the run ended, with the sentence before its last
 * line as the reason: none when that line is not one of the words asked for.
 */
export function readRunEnd(text: string): RunEnd | undefined {
  const lines = withoutInlineThinking(text)
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const [, word = "", rest = ""] =
    /^[^a-z]*(news|quiet|stalled|waiting|working)\b[^a-z0-9]*(.*)$/i.exec(
      lines.at(-1) ?? "",
    ) ?? [];
  const answer = Object.entries(ANSWERS).find(
    ([name]) => name === word.toLowerCase(),
  )?.[1];
  if (answer === undefined || (rest !== "" && answer.verdict !== "waiting")) {
    return undefined;
  }
  const question = questionLine(rest);
  return {
    ...answer,
    ...(question === undefined ? {} : { question }),
    reason: lines.slice(0, -1).join(" "),
  };
}

function isRunOpener(message: SessionMessage.WithParts, nudges = true) {
  return (
    message.role === "user" &&
    message.parts.some(
      (part) =>
        part.type === "data-scheduledRun" &&
        (nudges || part.data.nudge === undefined),
    )
  );
}

/**
 * What the run that started at the chat's last `scheduledRun` part (a nudge
 * starts with one too) last said: none when it ended without words, by an
 * error, or before any reply.
 */
export function lastRunReply(
  messages: SessionMessage.WithParts[],
): string | undefined {
  return lastAssistantTextIn(sinceRunStarted(messages));
}

/** The messages after the chat's last `scheduledRun` part, a nudge's included. */
function sinceRunStarted(messages: SessionMessage.WithParts[]) {
  const start = messages.findLastIndex((message) => isRunOpener(message));
  return messages.slice(start + 1);
}

/**
 * What refused the run that started at the chat's last `scheduledRun` part,
 * none when its last reply ended any other way.
 */
export function lastRunRefusal(
  messages: SessionMessage.WithParts[],
): RunRefusal | undefined {
  const reply = sinceRunStarted(messages).findLast(
    (message) => message.role === "assistant",
  );
  const error = reply?.metadata.error;
  if (error?.kind === "api-key") {
    return "sign-in";
  }
  if (error?.kind === "disk-full") {
    return "disk";
  }
  if (!error || !("classification" in error)) {
    return undefined;
  }
  switch (error.classification) {
    case "auth": {
      return "sign-in";
    }
    case "content-policy": {
      return "content";
    }
    case "context-overflow": {
      return "too-long";
    }
    case "unsendable-content": {
      // The next request leaves out what this one was refused for.
      return reply.metadata.refusedMedia?.length ||
        reply.metadata.refusedImageInput
        ? undefined
        : "unsendable";
    }
    case "usage-limit": {
      return (
        ("responseBody" in error
          ? planRefusalOf(error.responseBody)
          : undefined) ?? "usage"
      );
    }
    case undefined:
    case "rate-limit":
    case "transient":
    case "unknown": {
      return undefined;
    }
  }
}

/**
 * What the check reads of the chat's latest run beside its reply: what was
 * asked of the schedule, who started the run, and how the run before ended,
 * before anything the person wrote after it.
 */
export function runCheckInput(messages: SessionMessage.WithParts[]): {
  asked: string[];
  before: string | undefined;
  byPerson: boolean;
} {
  const start = messages.findLastIndex((message) =>
    isRunOpener(message, false),
  );
  const part = messages[start]?.parts.find(
    (each) => each.type === "data-scheduledRun",
  )?.data;
  const typed = messages
    .filter((message) => message.role === "user" && isTypedByUser(message))
    .map((message) =>
      message.parts
        .flatMap((each) => (each.type === "text" ? [each.text] : []))
        .join("\n")
        .trim(),
    )
    .filter((words) => words !== "")
    .slice(-MESSAGES_READ);
  const earlier = messages.slice(0, Math.max(0, start));
  const previous = earlier.findLastIndex((message) =>
    isRunOpener(message, false),
  );
  const since = previous === -1 ? [] : earlier.slice(previous + 1);
  const typedAt = since.findIndex(
    (message) => message.role === "user" && isTypedByUser(message),
  );
  return {
    asked: [
      ...(part?.instructions === undefined
        ? []
        : [part.instructions.slice(0, INSTRUCTIONS_MAX)]),
      ...typed.map((words) => words.slice(0, MESSAGE_MAX)),
    ],
    before: lastAssistantTextIn(
      typedAt === -1 ? since : since.slice(0, typedAt),
    ),
    byPerson: part?.by === "person",
  };
}

/**
 * A run's end with news where the person is sure to want to hear of it,
 * whatever the check said: a first run that is done has nothing to be the same
 * as, and one the person started is one they wait on.
 */
export function withSureNews(
  end: RunEnd,
  {
    before,
    byPerson,
  }: Pick<ReturnType<typeof runCheckInput>, "before" | "byPerson">,
): RunEnd {
  return end.verdict === "done" && (before === undefined || byPerson)
    ? { ...end, hasNews: true }
    : end;
}

/** Each chat's last checked run, by the reply it ended on, so everything that asks about it shares one call. */
const checks = new Map<
  ChatId,
  { end: Promise<RunEnd | undefined>; reply: StoreId.Message }
>();

/** The check of the chat's last checked run, for evals to read; none before one started. */
export function lastRunCheck(
  chatId: ChatId,
): Promise<RunEnd | undefined> | undefined {
  return checks.get(chatId)?.end;
}

/**
 * How the chat's scheduled run that just settled ended: waiting, without a
 * call, when it left a card up for the person; working while a video it asked
 * for is being made, which a nudge could pay for twice; stalled when its model
 * request was refused, whatever it said before (`lastRunRefusal`), or it ended
 * without a reply; otherwise one call per reply to the chat's own model at low
 * effort, which writes its reason before its verdict. What a reply asks the
 * person is saved on it, as `replyQuestion` saves an ordinary one's. None when
 * the chat has no model, or the answer can't be read.
 */
export async function scheduledRunEnd(
  models: ModelAccess,
  chatId: ChatId,
): Promise<RunEnd | undefined> {
  if ((await openAsks(chatId)).length > 0) {
    return { reason: "It left a card up for the person.", verdict: "waiting" };
  }
  if (videosInTheMaking(chatId).some(({ outcome }) => !outcome)) {
    return { reason: "A video is still being made.", verdict: "working" };
  }
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  const refusal = lastRunRefusal(messages.value);
  if (refusal !== undefined) {
    return {
      reason: "Its model request was refused.",
      refusal,
      verdict: "stalled",
    };
  }
  const said = lastRunReply(messages.value);
  const last = messages.value.findLast(({ role }) => role === "assistant");
  const reply = last?.id;
  if (said === undefined || reply === undefined) {
    const { metadata } = last ?? {};
    return {
      ...(metadata &&
        "synthetic" in metadata &&
        metadata.synthetic &&
        metadata.error?.kind === "unknown" && { notStarted: true }),
      reason: "It ended without a reply.",
      verdict: "stalled",
    };
  }
  const checked = checks.get(chatId);
  if (checked?.reply === reply) {
    return checked.end;
  }
  const end = checkRun({ chatId, messages: messages.value, models, said }).then(
    async (answered) => {
      if (answered?.question !== undefined) {
        await saveReplyQuestion({
          chatId,
          messageId: reply,
          question: answered.question,
          sessionId,
        }).catch((error: unknown) => {
          report(error, { area: "run-check" });
        });
      }
      return answered;
    },
  );
  checks.set(chatId, { end, reply });
  return end;
}

/** The end of a reply, as much as the check reads. */
function endOf(reply: string): string {
  return reply.length > REPLY_MAX ? `…${reply.slice(-REPLY_MAX)}` : reply;
}

async function checkRun({
  chatId,
  messages,
  models,
  said,
}: {
  chatId: ChatId;
  messages: SessionMessage.WithParts[];
  models: ModelAccess;
  said: string;
}): Promise<RunEnd | undefined> {
  const modelURI = await chatModelURI(models, chatId);
  if (!modelURI) {
    return undefined;
  }
  const configs = models.getAIProviderConfigs();
  const model = await fetchModel({
    captureException: report,
    configs,
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
  });
  if (!model.ok) {
    return undefined;
  }
  const aiSDKModel = await fetchAISDKModel({
    captureException: report,
    configs,
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
    gatewayFetch: aiGatewayFetch,
  });
  if (!aiSDKModel.ok) {
    return undefined;
  }
  const { asked, before, byPerson } = runCheckInput(messages);
  const result = await generateText({
    abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    instructions: RUN_CHECK_INSTRUCTIONS,
    maxOutputTokens: SHORT_ANSWER_MAX_OUTPUT_TOKENS,
    model: aiSDKModel.value,
    prompt: runCheckPrompt({
      asked,
      before: before === undefined ? undefined : endOf(before),
      reply: endOf(said),
    }),
    providerOptions: providerOptionsForModel(aiSDKModel.value, {
      effort: "low",
      reasoning: model.value.reasoning,
    }),
    telemetry: activityTelemetry({
      chatId,
      connection: connectionFor(configs, model.value.params.providerConfigId),
      purpose: "run-check",
    }),
  });
  const end = readRunEnd(result.text);
  return end && withSureNews(end, { before, byPerson });
}
