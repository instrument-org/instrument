import {
  type AIGatewayProviderConfig,
  makesVideo,
  videoMakerFor,
  type VideoOperation,
  VideoOperationSchema,
  type VideoProviderConfig,
  type VideoRequest,
  VideoRequestError,
} from "@instrument-org/ai-gateway";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import ms from "ms";
import { err, ok, type Result } from "neverthrow";
import path from "node:path";
import { z } from "zod";

import { getWorkspaceServerURL } from "../../logic/server/url";
import { publisher } from "../../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { recordActivity } from "../activity/record";
import { ChatReads } from "../chat-reads";
import { createWriteQueue } from "../create-write-queue";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { normalizePath } from "../normalize-path";
import { resolveChat, sessionOfChat } from "../record-folders";
import {
  type SelectedVideoModel,
  selectedModelWords,
} from "../select-media-model";
import { sessionToolFs, type ToolFs } from "../tool-fs";
import { getWorkspaceActorRef } from "../workspace-actor-ref";
import { getWorkspaceConfig } from "../workspace-config";
import { enqueueWake, type WakePart } from "./wake-queue";

/*
 * The videos being made. A provider makes one as a job of its own that takes
 * from half a minute to several, and is paid for once it is asked, so each is
 * kept in a file of this computer's (`video-jobs.json`, by the id of the call
 * that asked) from before the request goes out until the chat has been told
 * what came of it. Quitting loses nothing: the next launch asks after every
 * job the file has.
 */

const JobSchema = z.object({
  /** When it was asked for, epoch ms. */
  askedAt: z.number(),
  chatId: ChatIdSchema,
  /** What the file goes by while it is being made: the agent's own label for the call. */
  label: z.string(),
  model: z.object({ connection: z.string(), name: z.string() }),
  /** The model's id on its connection. */
  modelId: z.string(),
  /** What the provider names the job by; absent until it has answered the request. */
  operation: VideoOperationSchema.optional(),
  /** What came of it, once that is known and the chat is still to be told. */
  outcome: SessionMessageDataPart.VideoOutcomeSchema.optional(),
  /** Where the call asked for the file: the shell's absolute path, and as the agent reads it. */
  path: z.object({ resolved: z.string(), shown: z.string() }),
  providerConfigId: z.string(),
  /** The session that asked: the chat's own, or one of its tasks. */
  sessionId: StoreId.SessionSchema,
});

type Job = z.output<typeof JobSchema>;
type Outcome = SessionMessageDataPart.VideoOutcome;

/** A video being made, for the chat's window. */
export const VideoInTheMakingSchema = z.object({
  id: StoreId.PartSchema,
  label: z.string(),
  model: z.object({ connection: z.string(), name: z.string() }),
  startedAt: z.date(),
});
export type VideoInTheMaking = z.output<typeof VideoInTheMakingSchema>;

/** The jobs not yet told of, by the call that asked for each. */
const jobs = new Map<StoreId.Part, Job>();

/** How long a provider gets to take a request, which answers once the job is queued. */
const START_TIMEOUT_MS = ms("90 seconds");
const CHECK_TIMEOUT_MS = ms("1 minute");
const DOWNLOAD_TIMEOUT_MS = ms("10 minutes");

/** Providers keep a finished file for about a day, so nothing is asked after for longer. */
const GIVE_UP_MS = ms("24 hours");

/** Long enough that clips finishing together arrive as one note, as commands ending do. */
const WAKE_DEBOUNCE_MS = 1500;

/** The wait before a job of an age is asked after again. */
export function videoCheckWaitMs(ageMs: number): number {
  if (ageMs < ms("1 minute")) {
    return ms("5 seconds");
  }
  if (ageMs < ms("5 minutes")) {
    return ms("10 seconds");
  }
  return ageMs < ms("30 minutes") ? ms("30 seconds") : ms("2 minutes");
}

let waits = { checkMs: videoCheckWaitMs, wakeMs: WAKE_DEBOUNCE_MS };

/** The videos of a chat still being made, oldest first. */
export function videosInTheMaking(chatId: ChatId): VideoInTheMaking[] {
  return [...jobs]
    .filter(([, job]) => job.chatId === chatId && job.outcome === undefined)
    .map(([id, job]) => ({
      id,
      label: job.label,
      model: job.model,
      startedAt: new Date(job.askedAt),
    }))
    .toSorted((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/**
 * Goes on with the videos this computer was making when the app last closed.
 * One whose request the app closed on may or may not have reached the
 * provider, which nothing here can tell, so the chat is told that.
 */
export async function startVideoJobs(
  options: Partial<typeof waits> = {},
): Promise<void> {
  waits = { checkMs: videoCheckWaitMs, wakeMs: WAKE_DEBOUNCE_MS, ...options };
  const read = await readJsonRecord(jobsFile());
  if (read.kind === "missing") {
    return;
  }
  if (read.kind === "unreadable") {
    getWorkspaceConfig().captureException(
      new Error("The videos being made can't be read", { cause: read.cause }),
    );
    return;
  }
  for (const [key, value] of Object.entries(read.record)) {
    const id = StoreId.PartSchema.safeParse(key);
    const job = JobSchema.safeParse(value);
    // One of another build's stays in the file for that build.
    if (!id.success || !job.success || jobs.has(id.data)) {
      continue;
    }
    jobs.set(id.data, job.data);
    if (job.data.operation === undefined && job.data.outcome === undefined) {
      await settle(id.data, job.data, {
        id: id.data,
        model: job.data.model,
        path: job.data.path.shown,
        status: "unknown",
      });
    }
    publisher.publish("videoJobs.changed", { id: job.data.chatId });
    follow(id.data, 0);
  }
}

/**
 * Asks a provider for a video, once. Settles when the provider has taken the
 * request; the file comes later, and the chat's own session is woken with it.
 */
export async function askForVideo({
  id,
  job,
  request,
  selected: { config, model },
}: {
  id: StoreId.Part;
  job: Pick<Job, "chatId" | "label" | "path" | "sessionId">;
  request: Omit<VideoRequest, "modelId">;
  selected: SelectedVideoModel;
}): Promise<Result<void, VideoRequestError>> {
  const asking: Job = {
    ...job,
    askedAt: Date.now(),
    model: selectedModelWords({ config, model }),
    modelId: model.id,
    providerConfigId: config.id,
  };
  // On disk before anything is paid for.
  await keep(id, asking);
  jobs.set(id, asking);
  let operation: VideoOperation;
  try {
    operation = await videoMakerFor(config, getWorkspaceServerURL()).start(
      { ...request, modelId: model.id },
      AbortSignal.timeout(START_TIMEOUT_MS),
    );
  } catch (error) {
    record(asking, config, error instanceof Error ? error.message : "Failed");
    await forget(id);
    return err(
      error instanceof VideoRequestError
        ? error
        : new VideoRequestError(String(error), {
            cause: error,
            provider: config.type,
          }),
    );
  }
  const asked = { ...asking, operation };
  jobs.set(id, asked);
  // Followed whether or not this is kept: the provider is making it.
  await keep(id, asked).catch(report);
  publisher.publish("videoJobs.changed", { id: job.chatId });
  follow(id, waits.checkMs(0));
  return ok(undefined);
}

function follow(id: StoreId.Part, afterMs: number) {
  setTimeout(() => {
    void step(id).catch((error: unknown) => {
      report(error);
      followAgain(id);
    });
  }, afterMs).unref();
}

function followAgain(id: StoreId.Part) {
  const job = jobs.get(id);
  if (job) {
    follow(id, waits.checkMs(Date.now() - job.askedAt));
  }
}

/** Takes a job one step on: asked after, or what came of it told to its chat. */
async function step(id: StoreId.Part): Promise<void> {
  const job = jobs.get(id);
  if (!job) {
    return;
  }
  if (!resolveChat(job.chatId)) {
    await forget(id);
    return;
  }
  const outcome = job.outcome ?? (await outcomeOf(id, job));
  if (outcome === undefined) {
    followAgain(id);
    return;
  }
  if (job.outcome === undefined) {
    await settle(id, job, outcome);
  }
  if (!(await isTold(id, job))) {
    await enqueueWake({
      chatId: job.chatId,
      debounceMs: waits.wakeMs,
      key: "videos",
      merge: together,
      part: { data: { videos: [outcome] }, type: "data-videoEvent" },
      workspaceRef: getWorkspaceActorRef(),
    });
  }
  // The note is what the chat keeps, so the job goes only once it is there.
  if (await isTold(id, job)) {
    await forget(id);
  } else {
    followAgain(id);
  }
}

/** What came of a job, or nothing while it is still being made or can't be asked after. */
async function outcomeOf(
  id: StoreId.Part,
  job: Job,
): Promise<Outcome | undefined> {
  const about = { id, model: job.model };
  const failed = (reason: string): Outcome => ({
    ...about,
    path: job.path.shown,
    reason,
    status: "failed",
  });
  const { connection } = job.model;
  const standing = await standingOf(job);
  switch (standing.is) {
    case "failed": {
      return failed(standing.reason);
    }
    case "made": {
      return {
        ...about,
        ...(await saved(job, standing.bytes)),
        status: "made",
      };
    }
    case "waiting": {
      return Date.now() - job.askedAt < GIVE_UP_MS
        ? undefined
        : failed(
            standing.isReached
              ? `${connection} had not finished it after a day.`
              : `${connection} could not be asked for it for a day.`,
          );
    }
  }
}

type Standing =
  /** `isReached` says the provider answered, that it is still at it. */
  | { is: "failed"; reason: string }
  | { bytes: Uint8Array; is: "made" }
  | { is: "waiting"; isReached: boolean };

/** How a job stands with its provider, its file read where it is finished. */
async function standingOf(job: Job): Promise<Standing> {
  const config = getWorkspaceConfig()
    .getAIProviderConfigs()
    .find(({ id }) => id === job.providerConfigId);
  // Signed out or turned off: it may be back.
  if (!config || !isVideoConfig(config) || job.operation === undefined) {
    return { is: "waiting", isReached: false };
  }
  try {
    const checked = await videoMakerFor(config, getWorkspaceServerURL()).check({
      modelId: job.modelId,
      operation: job.operation,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    switch (checked.status) {
      case "completed": {
        const bytes = await checked.read(
          AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        );
        return bytes.byteLength === 0
          ? { is: "failed", reason: "Its file was empty." }
          : { bytes, is: "made" };
      }
      case "failed": {
        return { is: "failed", reason: checked.reason };
      }
      case "pending": {
        return { is: "waiting", isReached: true };
      }
    }
  } catch (error) {
    const status =
      error instanceof VideoRequestError ? error.status : undefined;
    // Everything else passes: offline, throttled, a key refused until the
    // person signs in again.
    return status === 404 || status === 410
      ? {
          is: "failed",
          reason: `${job.model.connection} no longer has it.`,
        }
      : { is: "waiting", isReached: false };
  }
}

function isVideoConfig(
  config: AIGatewayProviderConfig.Type,
): config is VideoProviderConfig {
  return makesVideo(config.type);
}

const saves = createWriteQueue();

/**
 * Writes a finished video where the call asked for it, under a free name, or
 * in the chat's work folder when that place can no longer be written. Says
 * where it is, and where it was asked for when that is elsewhere.
 */
function saved(
  { chatId, path: asked }: Job,
  bytes: Uint8Array,
): Promise<Pick<Outcome, "askedPath" | "path">> {
  // In order, so two finishing at once never take one name.
  return saves(chatId, async () => {
    const files = await sessionToolFs({ chatId });
    let written: string;
    try {
      written = await writeFree(files, asked.resolved, bytes);
    } catch (error) {
      const own = files.resolve(path.posix.basename(asked.resolved));
      if (own.isErr() || own.value === asked.resolved) {
        throw error;
      }
      written = await writeFree(files, own.value, bytes);
    }
    const shown = normalizePath(files.shown(written));
    return {
      ...(shown !== asked.shown && { askedPath: asked.shown }),
      path: shown,
    };
  });
}

/** Writes a file at a path, or beside it with a number when that is taken. */
async function writeFree(
  { fs }: ToolFs,
  wanted: string,
  bytes: Uint8Array,
): Promise<string> {
  const { dir, ext, name } = path.posix.parse(wanted);
  let free = wanted;
  for (let number = 2; await fs.exists(free); number++) {
    free = path.posix.join(dir, `${name}-${number.toString()}${ext}`);
  }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(free, bytes);
  return free;
}

/** Keeps what came of a job until its chat has been told. */
async function settle(id: StoreId.Part, job: Job, outcome: Outcome) {
  const settled = { ...job, outcome };
  jobs.set(id, settled);
  record(
    job,
    getWorkspaceConfig()
      .getAIProviderConfigs()
      .find((config) => config.id === job.providerConfigId),
    outcome.status === "made"
      ? undefined
      : (outcome.reason ?? "The app closed as it was asked for."),
  );
  await keep(id, settled).catch(report);
  publisher.publish("videoJobs.changed", { id: job.chatId });
}

/** Whether the chat's conversation has the note of what came of a job. */
async function isTold(id: StoreId.Part, { chatId }: Job): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return false;
  }
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    // Telling twice is worse than telling late.
    throw history.error;
  }
  return history.value.messages.some(({ parts }) =>
    parts.some(
      (part) =>
        part.type === "data-videoEvent" &&
        part.data.videos.some((video) => video.id === id),
    ),
  );
}

/** Two notes waiting to go as one. */
function together(waiting: WakePart, next: WakePart): undefined | WakePart {
  return waiting.type === "data-videoEvent" && next.type === "data-videoEvent"
    ? {
        data: { videos: [...waiting.data.videos, ...next.data.videos] },
        type: "data-videoEvent",
      }
    : next;
}

/** One row in the activity log for a request, however it ended. */
function record(
  { askedAt, chatId, modelId, sessionId }: Job,
  connection: AIGatewayProviderConfig.Type | undefined,
  error: string | undefined,
) {
  recordActivity(
    {
      chatId,
      ...(connection && { connection }),
      kind: "video",
      purpose: "video",
      sessionId,
    },
    {
      durationMs: Date.now() - askedAt,
      error: error ?? null,
      modelRequested: modelId,
      startedAt: askedAt,
      status: error === undefined ? "finished" : "failed",
    },
  );
}

function jobsFile() {
  return path.join(
    getWorkspaceConfig().workspaceMachineDir,
    WORKSPACE_MACHINE_ENTRIES.videoJobs,
  );
}

async function keep(id: StoreId.Part, job: Job) {
  await updateJsonRecord(jobsFile(), () => ({ [id]: job }));
}

async function forget(id: StoreId.Part) {
  const job = jobs.get(id);
  jobs.delete(id);
  if (job) {
    publisher.publish("videoJobs.changed", { id: job.chatId });
  }
  await updateJsonRecord(jobsFile(), () => ({ [id]: undefined })).catch(report);
}

function report(error: unknown) {
  getWorkspaceConfig().captureException(error);
}
