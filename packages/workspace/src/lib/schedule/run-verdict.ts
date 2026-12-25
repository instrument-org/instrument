import {
  fetchAISDKModel,
  fetchModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { generateText } from "ai";
import { alphabetical } from "radashi";

import { getWorkspaceServerURL } from "../../logic/server/url";
import { RUN_CHECK_INSTRUCTIONS } from "../../model-text/request/run-check-instructions";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { activityTelemetry, connectionFor } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { chatModelURI } from "../chat-settings";
import { openAsks } from "../chat/open-asks";
import { lastAssistantTextIn } from "../chat/reply-excerpt";
import { videosInTheMaking } from "../chat/video-jobs";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "../llm-token-limits";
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

/** How long the check may take, the run held open until it answers. */
const CHECK_TIMEOUT_MS = 60_000;

/** How much of the last reply the check reads, its end kept. */
const REPLY_MAX = 1500;

/**
 * The verdict a check's answer ends on, with the sentence before it as the
 * reason: none when its last line is not one of the four words. For a run
 * `cutOff` as a run of the workspace's host process ended, `working` is
 * `stalled`: what the run started ended with that process, and nothing is
 * left to report back.
 */
export function readRunVerdict(
  text: string,
  { cutOff = false }: { cutOff?: boolean } = {},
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
    : {
        reason: lines.slice(0, -1).join(" "),
        verdict: cutOff && verdict === "working" ? "stalled" : verdict,
      };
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
 * call, when it left a card up for the person; working while a video it asked
 * for is being made, which a nudge could pay for twice; stalled when it ended
 * without a reply; otherwise one call to the chat's own model at low effort, which
 * writes its reason before its verdict, read as for a run `cutOff`
 * (`readRunVerdict`). None when the chat has no model, or the answer can't
 * be read.
 */
export async function scheduledRunVerdict(
  chatId: ChatId,
  { cutOff = false }: { cutOff?: boolean } = {},
): Promise<undefined | { reason: string; verdict: RunVerdict }> {
  if ((await openAsks(chatId)).length > 0) {
    return { reason: "It left a card up for the person.", verdict: "waiting" };
  }
  if (videosInTheMaking(chatId).some(({ outcome }) => !outcome)) {
    return { reason: "A video is still being made.", verdict: "working" };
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
    instructions: RUN_CHECK_INSTRUCTIONS,
    maxOutputTokens: SHORT_ANSWER_MAX_OUTPUT_TOKENS,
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
  return readRunVerdict(result.text, { cutOff });
}
