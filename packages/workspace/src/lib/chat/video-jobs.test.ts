import {
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  TEST_VIDEO_MAKER_OVERRIDE_KEY,
  type VideoCheck,
  type VideoMaker,
  VideoRequestError,
} from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, SimulatedClock, waitFor } from "xstate";

import { executeToolCallMachine } from "../../machines/execute-tool-call";
import { withStoppedToolCallModelText } from "../../model-text/notes/stopped-tool-call-model-text";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { runTool } from "../../test/helpers/run-tool";
import { withTempDir } from "../../test/helpers/temp-dir";
import { GenerateVideo } from "../../tools/generate-video";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { setChatModel } from "../chat-settings";
import {
  forgetChatFolders,
  loadChatIndex,
  sessionOfChat,
} from "../record-folders";
import { scheduledRunEnd } from "../schedule/run-verdict";
import { workDir } from "../work-dir";
import { usePlaces } from "../../test/helpers/use-places";
import {
  forgetVideosOf,
  startVideoJobs,
  videoRequestsAnswered,
  videosInTheMaking,
} from "./video-jobs";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { createMockServices } from "../../test/helpers/mock-services";
import { type WorkspaceServices } from "../workspace-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

// The turn a wake starts is the machine's, which records what it was sent.
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

const root = withTempDir("video-jobs");
const model = createMockAIGatewayModel();
const start = vi.fn<VideoMaker["start"]>();
const check = vi.fn<VideoMaker["check"]>();
const made: VideoCheck = {
  read: () => Promise.resolve(new TextEncoder().encode("a clip")),
  status: "completed",
};

const GROK = {
  ...AIGatewayProviderConfig.Schema.parse({
    apiKey: "key",
    cacheIdentifier: "grok",
    displayName: "Grok",
    id: "grok-config",
    type: "x-ai",
  }),
  [TEST_VIDEO_MAKER_OVERRIDE_KEY]: { check, start } satisfies VideoMaker,
};

let configs: AIGatewayProviderConfig.Type[] = [];
let chatId: ChatId;
let jobsFile: string;
let sent = 0;
let services: WorkspaceServices;

beforeEach(async () => {
  start.mockReset().mockResolvedValue({ requestId: "job-1" });
  check.mockReset().mockResolvedValue({ status: "pending" });
  configs = [GROK];
  sent = 0;
  jobsFile = path.join(root.path, "machine", "video-jobs.json");
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root.path, "chats")),
    rootDir: WorkspaceDirSchema.parse(root.path),
    workFoldersDir: AbsolutePathSchema.parse(path.join(root.path, "work")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(root.path, "machine"),
    ),
  });
  const workspace = recordingWorkspace({
    onCall: () => {
      sent += 1;
    },
  });
  services = createMockServices({
    models: { ...NO_MODELS, getAIProviderConfigs: () => configs },
    browser,
    tabHost: {},
    workspace,
  });
  chatId = await chatFor(StoreId.newSessionId());
  (
    await setChatModel(
      NO_MODELS,
      chatId,
      AIGatewayModelURI.Schema.parse(
        "x-ai/grok-5?provider=x-ai&providerConfigId=grok-config",
      ),
    )
  )._unsafeUnwrap();
  await launch();
});

/** Goes on with what the file holds, as a launch does, without its waits and with fewer tries. */
function launch(checkMs = () => 0, wakeMs = 5) {
  return startVideoJobs(services, { checkMs, tries: 3, wakeMs });
}

async function kept(): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(jobsFile, "utf8").catch(() => "{}"));
}

async function ask(filePath = "clip") {
  const partId = StoreId.newPartId();
  const result = await runTool(
    GenerateVideo,
    {
      chatId,
      input: { explanation: "Film the harbor", filePath, prompt: "A harbor" },
      model,
      partId,
      sessionId: sessionOfChat(chatId)!,
      signal: AbortSignal.timeout(30_000),
    },
    services,
  );
  return { output: result._unsafeUnwrap(), partId };
}

/**
 * Every job is told of and gone from the file. Each step of one is several
 * file writes, which take most of a second on a Windows runner.
 */
async function over() {
  await vi.waitFor(
    async () => {
      expect(await kept()).toEqual({});
    },
    { timeout: 4000 },
  );
}

/** What the chat's conversation was told of its videos. */
async function told(): Promise<SessionMessageDataPart.VideoOutcome[]> {
  const history = await ChatReads.history({
    chatId,
    sessionId: sessionOfChat(chatId)!,
  });
  return history
    ._unsafeUnwrap()
    .messages.flatMap(({ parts }) =>
      parts.flatMap((part) =>
        part.type === "data-videoEvent" ? part.data.videos : [],
      ),
    );
}

/** A job as an earlier launch left it in the file. */
async function leftBehind(job: object) {
  const id = StoreId.newPartId();
  await fs.mkdir(path.dirname(jobsFile), { recursive: true });
  await fs.writeFile(
    jobsFile,
    JSON.stringify({
      [id]: {
        askedAt: Date.now(),
        chatId,
        label: "Film the harbor",
        model: { connection: "Grok", name: "Grok Imagine Video 1.5" },
        modelId: "grok-imagine-video-1.5",
        path: {
          // Under a file, where nothing can be written.
          resolved: path.posix.join(jobsFile, "clip.mp4"),
          shown: "Movies/clip.mp4",
        },
        providerConfigId: "grok-config",
        providerType: "x-ai",
        sessionId: sessionOfChat(chatId),
        ...job,
      },
    }),
  );
  return id;
}

describe("a video asked for", () => {
  it("is on disk before the provider is asked, and is told of once when it is made", async () => {
    let onDiskFirst: Record<string, unknown> = {};
    start.mockImplementation(async () => {
      onDiskFirst = await kept();
      return { requestId: "job-1" };
    });
    const { output, partId } = await ask();
    expect(output).toMatchObject({
      filePath: "clip.mp4",
      settings: { aspectRatio: "16:9", duration: 6, resolution: "720p" },
      state: "started",
    });
    expect(Object.keys(onDiskFirst)).toEqual([partId]);
    expect(await kept()).toMatchObject({
      [partId]: { operation: { requestId: "job-1" } },
    });
    expect(videosInTheMaking(chatId)).toMatchObject([
      { id: partId, label: "Film the harbor" },
    ]);

    check.mockResolvedValue(made);
    await over();
    expect(await told()).toEqual([
      {
        id: partId,
        model: { connection: "Grok", name: "Grok Imagine Video 1.5" },
        path: "clip.mp4",
        status: "made",
      },
    ]);
    expect(sent).toBe(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(videosInTheMaking(chatId)).toEqual([]);
  });

  it("is listed with what came of it until the chat is told", async () => {
    await launch(undefined, 200);
    const { partId } = await ask();
    expect(videosInTheMaking(chatId)[0]?.outcome).toBeUndefined();
    check.mockResolvedValue(made);
    await vi.waitFor(
      () => {
        expect(videosInTheMaking(chatId)).toMatchObject([
          { id: partId, outcome: { path: "clip.mp4", status: "made" } },
        ]);
      },
      { interval: 5 },
    );
    expect(await told()).toEqual([]);
    await over();
    expect(videosInTheMaking(chatId)).toEqual([]);
  });

  it("is forgotten with a chat removed while the provider was being asked", async () => {
    let answer = (_check: VideoCheck) => {};
    check.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await ask();
    await vi.waitFor(() => expect(check).toHaveBeenCalled());

    await fs.rm(path.join(root.path, "chats", chatId), { recursive: true });
    forgetChatFolders();
    await loadChatIndex();
    await forgetVideosOf(chatId);
    answer({ reason: "The prompt was refused.", status: "failed" });
    check.mockResolvedValue({ status: "pending" });
    // One asked for after the answer is written after anything the answer writes.
    chatId = await chatFor(StoreId.newSessionId());
    const later = await ask();

    expect(Object.keys(await kept())).toEqual([later.partId]);
  });

  it("keeps a scheduled run from being nudged until it is made", async () => {
    await ask();
    expect(await scheduledRunEnd(services.models, chatId)).toMatchObject({
      verdict: "working",
    });
    check.mockResolvedValue(made);
    await over();
    expect(await scheduledRunEnd(services.models, chatId)).toMatchObject({
      verdict: "stalled",
    });
  });

  it("is saved under a number when its name was taken meanwhile", async () => {
    await ask();
    const { output: second, partId } = await ask();
    expect(second).toMatchObject({ filePath: "clip.mp4" });
    check.mockResolvedValue(made);
    await over();
    const outcomes = await told();
    expect(new Set(outcomes.map((each) => each.path))).toEqual(
      new Set(["clip.mp4", "clip-2.mp4"]),
    );
    expect(outcomes.find((each) => each.path === "clip-2.mp4")?.askedPath).toBe(
      "clip.mp4",
    );
    expect(outcomes.some(({ id }) => id === partId)).toBe(true);
  });

  it.each([
    [402, false],
    [undefined, true],
  ])(
    "is not kept or tried again when the request ends with %s",
    async (status, mayHaveStarted) => {
      start.mockRejectedValue(
        new VideoRequestError("No credit left.", {
          provider: "x-ai",
          ...(status !== undefined && { status }),
        }),
      );
      const { output } = await ask();
      expect(output).toMatchObject({
        errorMessage: "No credit left.",
        errorType: "api-call",
        state: "failure",
        videoModel: { connection: "Grok" },
      });
      expect("mayHaveStarted" in output).toBe(mayHaveStarted);
      expect(await kept()).toEqual({});
      expect(start).toHaveBeenCalledTimes(1);
    },
  );
});

describe("a video whose call ran out of time", () => {
  /** Runs the call as a turn does, on a clock the test moves. */
  async function call() {
    const sessionId = sessionOfChat(chatId)!;
    const messageId = StoreId.newMessageId();
    const createdAt = new Date();
    await ChatWrites.saveMessage(
      {
        id: messageId,
        metadata: {
          createdAt,
          finishReason: "tool-calls",
          modelId: "grok-5",
          providerId: "x-ai",
          sessionId,
        },
        role: "assistant",
      },
      chatId,
    );
    const part: SessionMessagePart.ToolPartInputAvailable = {
      input: {
        explanation: "Film the harbor",
        filePath: "clip",
        prompt: "A harbor",
      },
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      state: "input-available",
      toolCallId: StoreId.ToolCallSchema.parse("call-1"),
      type: "tool-generate_video",
    };
    await ChatWrites.savePart(part, chatId);
    const clock = new SimulatedClock();
    const actor = createActor(executeToolCallMachine, {
      clock,
      input: { chatId, model, part, services, sessionId, startedEarly: false },
    });
    actor.start();
    return { actor, clock, part };
  }

  it("still reaches the chat, whose model is told not to ask for it again", async () => {
    let answer: (operation: { requestId: string }) => void = () => {};
    start.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { actor, clock, part } = await call();
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    clock.increment(3_600_000);
    await waitFor(actor, (state) => state.status === "done");

    const history = await ChatReads.history({
      chatId,
      sessionId: part.metadata.sessionId,
    });
    const stored = history
      ._unsafeUnwrap()
      .messages.flatMap(({ parts }) => parts)
      .find(({ metadata }) => metadata.id === part.metadata.id)!;
    expect(withStoppedToolCallModelText(stored)).toMatchObject({
      errorText: expect.stringMatching(
        /took too long\..*may be making the video.*Do not ask for it again/su,
      ),
      state: "output-error",
    });

    // The provider takes the request only once the call is over.
    answer({ requestId: "job-1" });
    check.mockResolvedValue(made);
    await over();
    expect(await told()).toMatchObject([
      { id: part.metadata.id, path: "clip.mp4", status: "made" },
    ]);
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe("a video left being made when the app closed", () => {
  it("is fetched at the next launch, into the work folder when its own can't be written", async () => {
    check.mockResolvedValue(made);
    const id = await leftBehind({ operation: { requestId: "job-1" } });
    await launch();
    await over();
    expect(await told()).toEqual([
      expect.objectContaining({
        askedPath: "Movies/clip.mp4",
        id,
        path: "clip.mp4",
        status: "made",
      }),
    ]);
    expect(
      await fs.readFile(path.join(workDir(chatId), "clip.mp4")),
    ).not.toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("is said to be unknown when the app closed before the provider answered", async () => {
    const id = await leftBehind({});
    await launch();
    await over();
    expect(await told()).toMatchObject([{ id, status: "unknown" }]);
    expect(start).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });

  it("is not told of again when the chat was told before the app closed", async () => {
    const { partId } = await ask();
    const left = Object.values(await kept())[0] as object;
    check.mockResolvedValue(made);
    await over();
    const [outcome] = await told();
    await fs.writeFile(
      jobsFile,
      JSON.stringify({ [partId]: { ...left, outcome } }),
    );
    await launch();
    await over();
    expect(await told()).toHaveLength(1);
    expect(sent).toBe(1);
  });

  it("waits while its connection is signed out, and is fetched once it is back", async () => {
    configs = [];
    await leftBehind({ operation: { requestId: "job-1" } });
    check.mockResolvedValue(made);
    const checkMs = vi.fn(() => 5);
    await launch(checkMs);
    // Each round picks the wait to its next one, so by the third two have passed.
    await vi.waitFor(() =>
      expect(checkMs.mock.calls.length).toBeGreaterThan(2),
    );
    expect(check).not.toHaveBeenCalled();
    configs = [GROK];
    await over();
    expect(await told()).toMatchObject([{ status: "made" }]);
  });

  it("is fetched after a weekend asleep though the first check finds no network", async () => {
    check
      .mockRejectedValueOnce(
        new VideoRequestError("Offline", { provider: "x-ai" }),
      )
      .mockResolvedValue(made);
    await leftBehind({
      askedAt: Date.now() - 60 * 3_600_000,
      operation: { requestId: "job-1" },
    });
    await launch();
    await over();
    expect(await told()).toMatchObject([{ status: "made" }]);
  });

  it("is fetched though its file is not there the first time", async () => {
    check
      .mockResolvedValueOnce({
        read: () =>
          Promise.reject(
            new VideoRequestError("Not found", {
              provider: "x-ai",
              status: 404,
            }),
          ),
        status: "completed",
      })
      .mockResolvedValue(made);
    await leftBehind({ operation: { requestId: "job-1" } });
    await launch();
    await over();
    expect(await told()).toMatchObject([{ status: "made" }]);
  });

  it("is fetched on the same account signed in again, which is a new connection", async () => {
    configs = [
      { ...GROK, id: AIProviderConfigIdSchema.parse("grok-config-2") },
    ];
    check.mockResolvedValue(made);
    await leftBehind({ operation: { requestId: "job-1" } });
    await launch();
    await over();
    expect(await told()).toMatchObject([{ status: "made" }]);
  });

  it("is said to be made but not saved when no place takes the file", async () => {
    check.mockResolvedValue(made);
    const name = `${"long".repeat(80)}.mp4`;
    await leftBehind({
      operation: { requestId: "job-1" },
      path: { resolved: path.posix.join(jobsFile, name), shown: name },
    });
    await launch();
    await over();
    expect(await told()).toMatchObject([
      {
        reason: expect.stringContaining(
          "It was made, but the file could not be saved",
        ),
        status: "failed",
      },
    ]);
  });

  it("holds a quit until the provider has answered", async () => {
    let answer: (operation: { requestId: string }) => void = () => {};
    start.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const asked = ask();
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    let isAnswered = false;
    const answered = videoRequestsAnswered().then(() => {
      isAnswered = true;
    });
    await Promise.resolve();
    expect(isAnswered).toBe(false);
    answer({ requestId: "job-1" });
    await answered;
    expect(Object.values(await kept())).toMatchObject([
      { operation: { requestId: "job-1" } },
    ]);
    await asked;
    check.mockResolvedValue(made);
    await over();
  });

  it.each([
    [
      "the provider no longer has it",
      () =>
        Promise.reject(
          new VideoRequestError("Gone", { provider: "x-ai", status: 404 }),
        ),
      {},
      "Grok no longer has it.",
    ],
    [
      "the provider gave up on it",
      () => Promise.resolve({ reason: "Blocked.", status: "failed" as const }),
      {},
      "Blocked.",
    ],
    [
      "a day has gone by",
      () => Promise.resolve({ status: "pending" as const }),
      { askedAt: Date.now() - 25 * 3_600_000 },
      "Grok had not finished it after a day.",
    ],
  ])("fails when %s", async (_label, answer, job, reason) => {
    check.mockImplementation(answer);
    await leftBehind({ operation: { requestId: "job-1" }, ...job });
    await launch();
    await over();
    expect(await told()).toMatchObject([{ reason, status: "failed" }]);
  });

  it("keeps a job it can't read for the build that wrote it", async () => {
    await leftBehind({ operation: { requestId: "job-1" }, path: "newer" });
    await launch();
    check.mockResolvedValue(made);
    await ask();
    await vi.waitFor(async () => {
      expect(await told()).toHaveLength(1);
      expect(Object.values(await kept())).toMatchObject([{ path: "newer" }]);
    });
  });
});
