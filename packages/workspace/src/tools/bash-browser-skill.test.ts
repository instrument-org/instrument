import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addChildTask } from "../lib/chat/children";
import { ChatWrites } from "../lib/chat-writes";
import { sessionOfChat } from "../lib/record-folders";
import { type Session } from "../schemas/session";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createMockServices, NO_APP } from "../test/helpers/mock-services";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";
import { runTool } from "../test/helpers/run-tool";
import { BashTool } from "./bash";

const model = createMockAIGatewayModel();
const services = createMockServices({
  ...NO_APP,
  browser: createStubBrowserConfig(),
  tabHost: {},
  workspace: recordingWorkspace(),
});
const createdAt = new Date("2026-01-01T00:00:00.000Z");

/**
 * The first `agent-browser` command a session runs brings the skill with it,
 * and once the model's view of the session no longer holds them, the next one
 * brings a pointer to them. `--help` stands in for a browser command: it is answered
 * by the wrapper without a browser, and it is still the command having run.
 */
describe("bash attaches the agent-browser skill", () => {
  let root: string;
  let chatId: ChatId;
  let sessionId: StoreId.Session;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "bash-browser-skill-"));
    const chatRoot = path.join(root, "tasks", `01k${"abs".padEnd(23, "0")}`);
    await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
    chatId = createMockChatConfigForDir(chatRoot, { model }).chatId;
    sessionId = StoreId.newSessionId();
  });

  afterEach(async () => {
    await fs.rm(root, { force: true, recursive: true });
  });

  async function bash(
    command: string,
    { asked = model, session = sessionId } = {},
  ) {
    const result = await runTool(
      BashTool,
      {
        input: { command, yieldMs: 30_000 },
        model: asked,
        sessionId: session,
        signal: new AbortController().signal,
        chatId,
      },
      services,
    );
    if (result.isErr()) {
      throw new Error(result.error.message);
    }
    return result.value;
  }

  /** Records a finished bash call the way a run does, so later calls see it. */
  async function record(
    output: Awaited<ReturnType<typeof bash>>,
  ): Promise<SessionMessage.Assistant> {
    const message: SessionMessage.Assistant = {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt,
        finishReason: "tool-calls",
        modelId: "test-model",
        providerId: "test",
        sessionId,
      },
      role: "assistant",
    };
    (await ChatWrites.saveMessage(message, chatId))._unsafeUnwrap();
    (
      await ChatWrites.savePart(
        {
          input: { command: output.command, yieldMs: 30_000 },
          metadata: {
            createdAt,
            endedAt: createdAt,
            id: StoreId.newPartId(),
            messageId: message.id,
            sessionId,
          },
          output,
          state: "output-available",
          toolCallId: "call-1",
          type: "tool-bash",
        },
        chatId,
      )
    )._unsafeUnwrap();
    return message;
  }

  async function saveSession(
    rolledOverAfterMessageId?: StoreId.Message,
    rolledOverUnderUsableTokens?: number,
    rolloverWindows?: Session.RolloverWindows,
  ) {
    (
      await ChatWrites.startSession(chatId, { createdAt, id: sessionId })
    )._unsafeUnwrap();
    if (rolledOverAfterMessageId !== undefined) {
      (
        await ChatWrites.rollover({
          after: rolledOverAfterMessageId,
          chatId,
          sessionId,
          usableTokens: rolledOverUnderUsableTokens,
          windows: rolloverWindows,
        })
      )._unsafeUnwrap();
    }
  }

  it("attaches nothing to a command that is not agent-browser", async () => {
    expect((await bash("echo hi")).browserSkill).toBeUndefined();
  });

  it("attaches the skill to the first agent-browser command only", async () => {
    await saveSession();
    const first = await bash("agent-browser --help");
    expect(first.browserSkill).toMatchObject({
      content: expect.stringContaining("# agent-browser in Instrument"),
      origin: "instrument",
    });
    await record(first);

    expect((await bash("agent-browser --help")).browserSkill).toBeUndefined();
  });

  it("holds it back from one failed command, for the next that works", async () => {
    await saveSession();
    const failed = await bash("agent-browser --help; false");
    expect(failed.exitCode).toBe(1);
    expect(failed.browserSkill).toBeUndefined();
    await record(failed);

    expect((await bash("agent-browser --help")).browserSkill).toMatchObject({
      content: expect.stringContaining("# agent-browser in Instrument"),
    });
  });

  it("sends it whole with the second failure, as a result Claude Code does not cut", async () => {
    await saveSession();
    await record(await bash("agent-browser --help; false"));
    const second = await bash("agent-browser --help; false");
    const rendered = BashTool.toModelOutput({
      input: { command: second.command, yieldMs: 30_000 },
      output: second,
      toolCallId: "call-1",
    });
    expect(rendered).toMatchObject({
      type: "text",
      value: expect.stringMatching(/^Exit code: 1\n[^]*# agent-browser in/),
    });
  });

  // Nothing answers these here, so `true` stands in for their having worked.
  it("holds it while a session only prints a local file", async () => {
    await saveSession();
    const printed = await bash(
      "echo '<p>Hi</p>' > page.html; agent-browser open page.html; agent-browser wait 1; agent-browser pdf page.pdf; agent-browser screenshot page.png; agent-browser tab close; true",
    );
    expect(printed.commands).toContain("agent-browser");
    expect(printed.browserSkill).toBeUndefined();
    await record(printed);

    expect(
      (await bash("agent-browser wait 1; agent-browser get title; true"))
        .browserSkill,
    ).toBeDefined();
  });

  it("sends it with a second failure to print a local file", async () => {
    await saveSession();
    await record(await bash("agent-browser pdf page.pdf; false"));
    expect(
      (await bash("agent-browser pdf page.pdf; false")).browserSkill,
    ).toBeDefined();
  });

  it("points back to it once a rollover drops the turn that carried it", async () => {
    await saveSession();
    const earlier = await record(await bash("echo earlier"));
    const carried = await record(await bash("agent-browser --help"));
    await saveSession(earlier.id);
    expect((await bash("agent-browser --help")).browserSkill).toBeUndefined();

    // A cut right after the step that handed it over carries that step, the
    // guide with it (`carriedStep`).
    await saveSession(carried.id);
    expect((await bash("agent-browser --help")).browserSkill).toBeUndefined();

    const after = await record(await bash("echo after"));
    await saveSession(after.id);
    const pointer = await bash("agent-browser --help");
    expect(pointer.browserSkill).toEqual({
      content: "",
      contentTruncated: false,
      earlier: true,
      name: "agent-browser",
      origin: "instrument",
    });
    await record(pointer);

    expect((await bash("agent-browser --help")).browserSkill).toBeUndefined();
  });

  it("attaches it whole to a session never handed it, whatever its rollovers", async () => {
    await saveSession();
    const later = await record(await bash("echo later"));
    await saveSession(later.id);

    expect((await bash("agent-browser --help")).browserSkill).toMatchObject({
      content: expect.stringContaining("# agent-browser in Instrument"),
    });
  });

  it("attaches it to a task forked after the chat rolled over past the turn that carried it", async () => {
    // The chat's own session, which a task carries on from.
    const chatSession = sessionOfChat(chatId);
    if (!chatSession) {
      throw new Error("the mock chat has no session of its own");
    }
    sessionId = chatSession;
    await saveSession();
    await record(await bash("agent-browser --help"));
    const later = await record(await bash("echo later"));
    await saveSession(later.id);
    const task = await addChildTask(chatId, {
      createdAt,
      forkedAtMessageId: later.id,
      id: StoreId.newSessionId(),
      rolledOverAfterMessageId: later.id,
      title: "Forked",
      updatedAt: createdAt,
    });

    expect(
      (await bash("agent-browser --help", { session: task.id })).browserSkill,
    ).toMatchObject({ earlier: true });
  });

  it("counts the turn before a rollover as carrying it for a model the session lifted the boundary for", async () => {
    await saveSession();
    await record(await bash("agent-browser --help"));
    const later = await record(await bash("echo later"));
    const roomy = createMockAIGatewayModel({
      canonicalId: "roomy-model-id",
      contextLength: 200_000,
    });
    await saveSession(later.id, 1000, {
      "roomy-model-id": { lifted: true, usableTokens: 160_000 },
    });

    expect(
      (await bash("agent-browser --help", { asked: roomy })).browserSkill,
    ).toBeUndefined();
    expect((await bash("agent-browser --help")).browserSkill).toMatchObject({
      earlier: true,
    });
  });

  it("renders a pointer to a guide handed over before the window", async () => {
    const output = await bash("echo hi");
    const rendered = BashTool.toModelOutput({
      input: { command: output.command, yieldMs: 30_000 },
      output: {
        ...output,
        browserSkill: {
          content: "",
          contentTruncated: false,
          earlier: true,
          name: "agent-browser",
          origin: "instrument",
        },
        durationMs: 5,
        output: "done\n",
      },
      toolCallId: "call-1",
    });
    if (rendered.type !== "text") {
      throw new TypeError(`Expected text output, got ${rendered.type}`);
    }
    expect(rendered.value).toMatchInlineSnapshot(`
      "Exit code: 0

      Command output:

      done

      Duration: 5 ms

      <instrument-system-note>
      You were given the \`agent-browser\` guide earlier in this session, in turns no longer shown here. Keep working the way you were; \`load_skill\` with \`agent-browser\` shows it again if you need it.
      </instrument-system-note>"
    `);
  });

  it("renders the skill last, after the command output", async () => {
    const output = await bash("agent-browser --help");
    const rendered = BashTool.toModelOutput({
      input: { command: output.command, yieldMs: 30_000 },
      output: {
        ...output,
        // A short guide, so the snapshot shows the frame around it.
        browserSkill: {
          content: "# Browser\n\nOpen, then act on refs.",
          contentTruncated: false,
          name: "agent-browser",
          origin: "instrument",
        },
        durationMs: 5,
        output: "help text\n",
      },
      toolCallId: "call-1",
    });
    if (rendered.type !== "text") {
      throw new TypeError(`Expected text output, got ${rendered.type}`);
    }
    expect(rendered.value).toMatchInlineSnapshot(`
      "Exit code: 0

      Command output:

      help text

      Duration: 5 ms

      <instrument-system-note>
      The \`agent-browser\` guide comes once a session, with the output below. Follow it for the rest of your browser work; there is no need to load it. \`agent-browser skills get core --full\` prints the references it links to.
      </instrument-system-note>

      Everything below is the text of the skill "agent-browser".

      # Browser

      Open, then act on refs."
    `);
  });
});
