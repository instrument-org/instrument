import {
  fetchAISDKModel,
  fetchModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { generateText } from "ai";
import { alphabetical, dedent } from "radashi";

import { getWorkspaceServerURL } from "../../logic/server/url";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { activityTelemetry, connectionFor } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { chatModelURI } from "../chat-settings";
import { openAsks } from "../chat/open-asks";
import { lastAssistantTextIn } from "../chat/reply-excerpt";
import { sessionOfChat } from "../record-folders";
import { withoutInlineThinking } from "../without-inline-thinking";
import { getWorkspaceConfig } from "../workspace-config";

/**
 * How a scheduled run ended, read from its last reply: its work finished,
 * still going on its own (a command it left running wakes it), waiting on
 * the person, or stopped short with nothing coming to wake it.
 */
export type RunVerdict = "done" | "stalled" | "waiting" | "working";

const VERDICTS: readonly RunVerdict[] = [
  "done",
  "working",
  "waiting",
  "stalled",
];

/** How long the check may take: the scheduler checks one run at a time. */
const CHECK_TIMEOUT_MS = 60_000;

/** How much of the last reply the check reads, its end kept. */
const REPLY_MAX = 1500;

const INSTRUCTIONS = dedent`
  An AI agent just finished a scheduled run of a chat, with nobody watching. Read its last reply and say how the run ended.

  - done: the work the run was for is finished, or there was nothing to do this time.
  - working: the agent says something it started is still running and will report back.
  - waiting: the agent needs the person: a question, a choice, a sign-in, or something only they can do.
  - stalled: the agent stopped partway, said it would continue, or gave up on an error, with nothing left running.

  First write one sentence on why. Then, on the last line, write only one word: done, working, waiting or stalled.
`;

/**
 * The verdict a check's answer ends on, with the sentence before it as the
 * reason: none when its last line is not one of the four words.
 */
export function readRunVerdict(
  text: string,
): undefined | { reason: string; verdict: RunVerdict } {
  const lines = withoutInlineThinking(text)
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const last = lines
    .at(-1)
    ?.toLowerCase()
    .replaceAll(/[^a-z]/g, "");
  const verdict = VERDICTS.find((each) => each === last);
  return verdict === undefined
    ? undefined
    : { reason: lines.slice(0, -1).join(" "), verdict };
}

/**
 * What the run that started at the chat's last `scheduledRun` part (a nudge
 * starts with one too) last said: none when it ended without words, by an
 * error, or before any reply.
 */
export function lastRunReply(
  messages: SessionMessage.WithParts[],
): string | undefined {
  const sorted = alphabetical(messages, (message) => message.id);
  const start = sorted.findLastIndex(
    (message) =>
      message.role === "user" &&
      message.parts.some((part) => part.type === "data-scheduledRun"),
  );
  return lastAssistantTextIn(sorted.slice(start + 1));
}

/**
 * How the chat's scheduled run that just settled ended: waiting, without a
 * call, when it left a card up for the person; stalled when it ended without
 * a reply; otherwise one call to the chat's own model at low effort, which
 * writes its reason before its verdict. None when the chat has no model, or
 * the answer can't be read.
 */
export async function scheduledRunVerdict(
  chatId: ChatId,
): Promise<undefined | { reason: string; verdict: RunVerdict }> {
  if ((await openAsks(chatId)).length > 0) {
    return { reason: "It left a card up for the person.", verdict: "waiting" };
  }
  const sessionId = sessionOfChat(chatId);
  const modelURI = await chatModelURI(chatId);
  if (!sessionId || !modelURI) {
    return undefined;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  const said = lastRunReply(messages.value);
  if (said === undefined) {
    return { reason: "It ended without a reply.", verdict: "stalled" };
  }
  const reply = said.length > REPLY_MAX ? `…${said.slice(-REPLY_MAX)}` : said;
  const workspaceConfig = getWorkspaceConfig();
  const configs = workspaceConfig.getAIProviderConfigs();
  const model = await fetchModel({
    captureException: workspaceConfig.captureException,
    configs,
    modelCache: workspaceConfig.modelCache,
    modelRoutes: workspaceConfig.modelRoutes,
    modelURI,
  });
  if (!model.ok) {
    return undefined;
  }
  const aiSDKModel = await fetchAISDKModel({
    captureException: workspaceConfig.captureException,
    configs,
    modelCache: workspaceConfig.modelCache,
    modelRoutes: workspaceConfig.modelRoutes,
    modelURI,
    workspaceServerURL: getWorkspaceServerURL(),
  });
  if (!aiSDKModel.ok) {
    return undefined;
  }
  const result = await generateText({
    abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    instructions: INSTRUCTIONS,
    maxOutputTokens: 400,
    model: aiSDKModel.value,
    prompt: `Last reply:\n\n${reply}`,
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
  return readRunVerdict(result.text);
}
