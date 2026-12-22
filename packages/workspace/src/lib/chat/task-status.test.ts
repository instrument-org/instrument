import { STREAM_ENDED_EARLY_MESSAGE } from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import {
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { bumpChatGeneration } from "../chat-generation";
import { ChatWrites } from "../chat-writes";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { closeWorkspaceDb } from "../workspace-db";
import { markTaskStopped } from "./children";
import { taskStatus } from "./task-status";

let counter = 0;
const freshChat = () =>
  createMockChatConfig(
    ChatIdSchema.parse(`status-${Date.now()}-${(counter += 1)}`),
  );

interface PartIds {
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}

function assistant(
  sessionId: StoreId.Session,
  parts: ((ids: PartIds) => SessionMessage.WithParts["parts"][number])[],
  metadata: Partial<SessionMessage.Assistant["metadata"]> = {},
): SessionMessage.AssistantWithParts {
  const messageId = StoreId.newMessageId();
  return {
    id: messageId,
    metadata: {
      createdAt: new Date(),
      finishReason: "stop",
      modelId: "glm-5.3-flash",
      providerId: "openai-compatible",
      sessionId,
      ...metadata,
    },
    parts: parts.map((part) => part({ messageId, sessionId })),
    role: "assistant",
  };
}

const partMetadata = (ids: PartIds) => ({
  createdAt: new Date(),
  id: StoreId.newPartId(),
  ...ids,
});

/** A finished call labeled with the work the agent was in the middle of. */
const activity =
  (explanation: string) =>
  (ids: PartIds): SessionMessage.WithParts["parts"][number] => ({
    input: {
      explanation,
      questions: [
        {
          choices: [{ label: "Desktop" }, { label: "Documents" }],
          header: "Folder",
          question: "Where?",
        },
      ],
    },
    metadata: { ...partMetadata(ids), endedAt: new Date() },
    output: { declined: true, note: undefined },
    state: "output-available",
    toolCallId: `call_${explanation}`,
    type: "tool-choose",
  });

async function withSession(chatId: ReturnType<typeof freshChat>) {
  const sessionId = StoreId.newSessionId();
  await ChatWrites.startSession(chatId, {
    createdAt: new Date(),
    id: sessionId,
  });
  return sessionId;
}

describe("taskStatus", () => {
  it("says what a finished task said, in one line", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [
        (ids) => ({
          metadata: partMetadata(ids),
          text: "Done: 52 posts, ads skipped.\nThe file is in your folder.",
          type: "text",
        }),
      ]),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({
      kind: "done",
      line: "Done: 52 posts, ads skipped.",
    });
  });

  it("names what a finished task wrote when its reply was only the files it handed over", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [
        (ids) => ({
          metadata: partMetadata(ids),
          text: "```files\n/Users/sam/Instrument/quotes/compared.html\n```",
          type: "text",
        }),
      ]),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({ kind: "done", line: "Wrote compared.html" });
  });

  it("reads a reply past the files it opens with, and cuts the line after that", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    const words = "The second quote is cheaper once delivery is in.".repeat(3);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [
        (ids) => ({
          metadata: partMetadata(ids),
          text: `\`\`\`files\n/Users/sam/Instrument/quotes/compared.html\n\`\`\`\n\n${words}`,
          type: "text",
        }),
      ]),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status.line).toBe(`${words.slice(0, 90)}…`);
  });

  it("says what a task stopped in the middle of when the stop cut its reply off", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [activity("Locating any bundled QuickJS runtime")], {
        finishReason: "tool-calls",
      }),
      chatId,
    );
    // The message the model was streaming when the stop landed: a step and
    // nothing after it.
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            metadata: { ...partMetadata(ids), stepCount: 12 },
            type: "step-start",
          }),
        ],
        {
          error: { kind: "aborted", message: "Aborted" },
          finishReason: "aborted",
        },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({
      kind: "done",
      line: "Stopped while locating any bundled QuickJS runtime",
    });
  });

  it("reads a task whose request timed out as failed, saying it timed out", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [activity("Reading the vault")], {
        finishReason: "tool-calls",
      }),
      chatId,
    );
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            metadata: { ...partMetadata(ids), stepCount: 3 },
            type: "step-start",
          }),
        ],
        {
          error: { kind: "aborted", message: "Aborted", reason: "timeout" },
          finishReason: "aborted",
        },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({
      kind: "failed",
      line: "Timed out while reading the vault",
    });
  });

  it("says what a task stopped in the middle of when the stop landed on a tool call", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            errorText: "This action was stopped by you.",
            input: {
              command: "cp -R repo copy",
              explanation: "Completing repository copy",
              yieldMs: 30_000,
            },
            metadata: { ...partMetadata(ids), endedAt: new Date() },
            state: "output-error",
            toolCallId: "call_1",
            type: "tool-bash",
          }),
        ],
        { finishReason: "tool-calls" },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status.line).toBe("Stopped while completing repository copy");
  });

  it("says the app's closing cut a task off, rather than calling it done", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    // An earlier step said something, then the turn went on to the call the
    // quit landed on.
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            metadata: partMetadata(ids),
            text: "Starting the count now.",
            type: "text",
          }),
        ],
        { finishReason: "tool-calls" },
      ),
      chatId,
    );
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            errorText: INTERRUPTED_TOOL_CALL_ERROR_TEXT,
            input: {
              activity: "Counting to a million",
              command: "python count.py",
              yieldMs: 30_000,
              explanation: "Run the count",
            },
            metadata: { ...partMetadata(ids), endedAt: new Date() },
            state: "output-error",
            toolCallId: "call_1",
            type: "tool-bash",
          }),
        ],
        { finishReason: "tool-calls" },
      ),
      chatId,
    );
    await markTaskStopped(chatId, sessionId, "app");

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toMatchInlineSnapshot(`
      {
        "kind": "failed",
        "line": "The app closed while counting to a million",
      }
    `);
  });

  it("says the app's closing cut a task off when only the next launch's sweep saw it", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            errorText: INTERRUPTED_TOOL_CALL_ERROR_TEXT,
            input: {
              command: "curl -s https://example.com/page/7",
              yieldMs: 30_000,
              explanation: "Fetching page 7 of 20",
            },
            metadata: { ...partMetadata(ids), endedAt: new Date() },
            state: "output-error",
            toolCallId: "call_1",
            type: "tool-bash",
          }),
        ],
        { finishReason: "tool-calls" },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toMatchInlineSnapshot(`
      {
        "kind": "failed",
        "line": "The app closed while fetching page 7 of 20",
      }
    `);
  });

  it("says chats restarting cut a task off when the next run's sweep saw it with the app open", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            errorText: RESTARTED_TOOL_CALL_ERROR_TEXT,
            input: {
              command: "curl -s https://example.com/page/7",
              yieldMs: 30_000,
              explanation: "Fetching page 7 of 20",
            },
            metadata: { ...partMetadata(ids), endedAt: new Date() },
            state: "output-error",
            toolCallId: "call_1",
            type: "tool-bash",
          }),
        ],
        { finishReason: "tool-calls" },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toMatchInlineSnapshot(`
      {
        "kind": "failed",
        "line": "Chats restarted while fetching page 7 of 20",
      }
    `);
  });

  // A build from before chats restarting was told apart shares the index and
  // keeps the app-closed line for the same records.
  it("reads a restart again from a line an earlier build kept", async () => {
    const chatId = freshChat();
    const config = getWorkspaceConfig();
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "task-status-"));
    const databaseFile = path.join(root, "workspace.db");
    setWorkspaceConfig({
      ...config,
      workspaceDbFile: AbsolutePathSchema.parse(databaseFile),
    });
    try {
      const sessionId = await withSession(chatId);
      await ChatWrites.saveMessageWithParts(
        assistant(
          sessionId,
          [
            (ids) => ({
              errorText: RESTARTED_TOOL_CALL_ERROR_TEXT,
              input: {
                command: "curl -s https://example.com/page/7",
                yieldMs: 30_000,
                explanation: "Fetching page 7 of 20",
              },
              metadata: { ...partMetadata(ids), endedAt: new Date() },
              state: "output-error",
              toolCallId: "call_1",
              type: "tool-bash",
            }),
          ],
          { finishReason: "tool-calls" },
        ),
        chatId,
      );
      const ref = { chatId, isRunning: false, sessionId };
      expect((await taskStatus(ref)).line).toBe(
        "Chats restarted while fetching page 7 of 20",
      );
      closeWorkspaceDb();

      const { DatabaseSync } = await import("node:sqlite");
      const database = new DatabaseSync(databaseFile);
      try {
        database.exec(
          "UPDATE task_statuses SET value = json_set(value, '$.json.line', 'The app closed while fetching page 7 of 20')",
        );
      } finally {
        database.close();
      }
      // Nothing held in memory, as at the next launch.
      bumpChatGeneration(chatId, sessionId);

      expect((await taskStatus(ref)).line).toBe(
        "Chats restarted while fetching page 7 of 20",
      );
    } finally {
      closeWorkspaceDb();
      setWorkspaceConfig(config);
      await fs.rm(root, { force: true, recursive: true });
    }
  });

  it("keeps the case of a step that opens on an acronym", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [activity("PDF export of the report")], {
        error: { kind: "aborted", message: "Aborted" },
        finishReason: "aborted",
      }),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status.line).toBe("Stopped while PDF export of the report");
  });

  it("says a task stopped when nothing says what it was doing", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [], {
        error: { kind: "aborted", message: "Aborted" },
        finishReason: "aborted",
      }),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({ kind: "done", line: "Stopped" });
  });

  it("names a model error in the words the transcript uses", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [activity("Reading the brief")], {
        error: {
          classification: "rate-limit",
          kind: "unknown",
          message: "429 upstream rate limit",
        },
        finishReason: "error",
      }),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({ kind: "failed", line: "Model is busy" });
  });

  it("says a reply that stopped partway was cut off rather than stopped", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(sessionId, [activity("Reading the brief")], {
        error: {
          classification: "transient",
          kind: "unknown",
          message: STREAM_ENDED_EARLY_MESSAGE,
        },
        finishReason: "error",
      }),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({ kind: "failed", line: "Reply was cut off" });
  });

  it("names the step limit a task ran into", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            data: { maxStepCount: 200 },
            metadata: partMetadata(ids),
            type: "data-maxSteps",
          }),
        ],
        {
          finishReason: "max-steps",
          modelId: "synthetic",
          providerId: "system",
          synthetic: true,
        },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({
      kind: "done",
      line: "Stopped at the 200-step limit",
    });
  });

  it("does not call a task that ran out of room to write a failure", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);
    await ChatWrites.saveMessageWithParts(
      assistant(
        sessionId,
        [
          (ids) => ({
            data: { continuations: 1 },
            metadata: partMetadata(ids),
            type: "data-outputLimit",
          }),
        ],
        {
          finishReason: "length",
          modelId: "synthetic",
          providerId: "system",
          synthetic: true,
        },
      ),
      chatId,
    );

    const status = await taskStatus({
      isRunning: false,
      sessionId,
      chatId,
    });

    expect(status).toEqual({
      kind: "done",
      line: "Cut off at the output limit",
    });
  });

  it("says the step while it runs", async () => {
    const chatId = freshChat();
    const sessionId = await withSession(chatId);

    const status = await taskStatus({ isRunning: true, sessionId, chatId });

    expect(status.kind).toBe("running");
    expect(status.line).toBe("Working");
  });
});
