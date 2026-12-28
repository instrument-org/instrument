import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import {
  beginTurnFileVersions,
  keepOriginal,
} from "../lib/chat/turn-originals";
import { keptReader } from "../lib/chat/version-records";
import { chatFor } from "../test/helpers/chat-record";
import { type HandOff } from "../lib/shell-commands/task-hand-off";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../test/helpers/mock-chat-config";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../lib/workspace-config";
import { TOOL_NAMES } from "../tools/name";
import { instrumentAgent, shouldContinueAfterHandingOff } from "./instrument";

const sessionId = StoreId.newSessionId();
const createdAt = new Date("2026-01-01T00:00:00.000Z");

function assistant(
  ...parts: ((messageId: StoreId.Message) => SessionMessagePart.Type)[]
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: {
      createdAt,
      finishReason: "stop",
      modelId: "mock-model",
      providerId: "instrument",
      sessionId,
    },
    parts: parts.map((part) => part(id)),
    role: "assistant",
  };
}

function partMetadata(messageId: StoreId.Message) {
  return { createdAt, id: StoreId.newPartId(), messageId, sessionId };
}

function user(
  ...parts: ((messageId: StoreId.Message) => SessionMessagePart.Type)[]
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: { createdAt, sessionId },
    parts: parts.map((part) => part(id)),
    role: "user",
  };
}

const text =
  (value: string) =>
  (messageId: StoreId.Message): SessionMessagePart.Type => ({
    metadata: partMetadata(messageId),
    state: "done",
    text: value,
    type: "text",
  });

const bash =
  (command: string, output: string, handOffs?: HandOff[]) =>
  (messageId: StoreId.Message): SessionMessagePart.Type => ({
    input: { command, explanation: "Running", yieldMs: 1000 },
    metadata: { ...partMetadata(messageId), endedAt: createdAt },
    output: {
      command,
      commands: [command.split(" ")[0] ?? command],
      durationMs: 0,
      exitCode: 0,
      ...(handOffs ? { handOffs } : {}),
      omittedBytes: 0,
      output,
    },
    state: "output-available",
    toolCallId: `call-${messageId}`,
    type: "tool-bash",
  });

/** A search Claude Code ran inside the step, as a Claude account records it. */
const providerSearch = (
  messageId: StoreId.Message,
): SessionMessagePart.Type => ({
  input: { query: "figma news" },
  metadata: { ...partMetadata(messageId), endedAt: createdAt },
  output: {
    results: { kind: "summary", sources: [], text: "Figma reported Q3." },
    state: "success",
  },
  providerExecuted: true,
  state: "output-available",
  toolCallId: `call-${messageId}`,
  type: "tool-web_search",
});

const askPermission =
  (state: "allowed" | "asked") =>
  (messageId: StoreId.Message): SessionMessagePart.Type => ({
    input: {
      explanation: "Asking for Desktop",
      kind: "folder",
      reason: "So I can put the copy there.",
      target: "/Users/sam/Desktop",
    },
    metadata: { ...partMetadata(messageId), endedAt: createdAt },
    output:
      state === "asked"
        ? { kind: "folder", state, target: "/Users/sam/Desktop" }
        : { state, target: "/Users/sam/Desktop" },
    state: "output-available",
    toolCallId: `call-${messageId}`,
    type: "tool-ask_permission",
  });

const choose =
  (output: { asked: true }) =>
  (messageId: StoreId.Message): SessionMessagePart.Type => ({
    input: {
      explanation: "Asking which tone",
      questions: [
        {
          choices: [{ label: "Warm" }, { label: "Playful" }],
          header: "Tone",
          question: "Which tone should the tagline have?",
        },
      ],
    },
    metadata: { ...partMetadata(messageId), endedAt: createdAt },
    output,
    state: "output-available",
    toolCallId: `call-${messageId}`,
    type: "tool-choose",
  });

const connectApp =
  (state: "asked" | "connected") =>
  (messageId: StoreId.Message): SessionMessagePart.Type => ({
    input: {
      explanation: "Asking to connect Reminders",
      reason: "So I can add the reminder.",
      slugs: ["apple-reminders"],
    },
    metadata: { ...partMetadata(messageId), endedAt: createdAt },
    output: {
      apps: [
        state === "asked"
          ? {
              kind: "run",
              name: "Reminders",
              slug: "apple-reminders",
              state,
            }
          : { name: "Reminders", slug: "apple-reminders", state },
      ],
    },
    state: "output-available",
    toolCallId: `call-${messageId}`,
    type: "tool-connect_app",
  });

const taskNew = bash(
  "instrument task new --name 'Lisbon' <<'EOF'\nFind a hotel.\nEOF",
  'Created lisbon-hotel ("Lisbon"). It is running now.\n',
  [
    {
      kind: "created",
      sessionId: StoreId.SessionSchema.parse("ses_01K4M8C2B5N7R0T3V6X9Z1D4F7"),
    },
  ],
);

describe("shouldContinueAfterHandingOff", () => {
  it("ends the turn on a reply whose only call the provider ran inside the step", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("what did figma announce?")),
          assistant(providerSearch, text("Figma reported Q3.")),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("carries on after a reply with a call this app ran", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("what is in here?")),
          assistant(providerSearch, bash("ls", "notes.md")),
        ],
      }),
    ).resolves.toBe(true);
  });

  it("ends the turn once a task was made and a line was said", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("find me a hotel in lisbon")),
          assistant(text("Looking for one."), taskNew),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("ends the turn on a permission card, with no step after it for a line", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("put a copy on my desktop")),
          assistant(askPermission("asked")),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("ends the turn on a question's card, with no step after it for a line", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("write me a tagline, ask me the tone first")),
          assistant(choose({ asked: true })),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("ends the turn on a sign-in card, with no step after it for a line", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("remind me to call the dentist")),
          assistant(connectApp("asked")),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("carries on when the app asked for was already connected", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("remind me to call the dentist")),
          assistant(connectApp("connected")),
        ],
      }),
    ).resolves.toBe(true);
  });

  it("ends the turn on a card a bash command raised, with no step after it", async () => {
    const request =
      "instrument window wait tab_01K4M8C2B5N7R0T3V6X9Z1D4F7 --title 'Sign in' --reason 'Only you can sign in.'";
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("add the cart to my order")),
          assistant((messageId) => {
            const part = bash(
              request,
              "Waiting for the user on tab …\n",
            )(messageId);
            return part.type === "tool-bash" &&
              part.state === "output-available"
              ? { ...part, output: { ...part.output, asks: ["ask-1"] } }
              : part;
          }),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("carries on when the folder asked for was already allowed", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("put a copy on my desktop")),
          assistant(askPermission("allowed")),
        ],
      }),
    ).resolves.toBe(true);
  });

  it("gives a hand-off that said nothing one more step, for the line", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [user(text("find me a hotel in lisbon")), assistant(taskNew)],
      }),
    ).resolves.toBe(true);
  });

  it("keeps the turn open when the task waits on the user's answer to a system ask", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("put cat.md on my desktop")),
          assistant(
            text("Making it now."),
            bash(
              "instrument task new --name 'cat.md' --folder /Users/sam/Desktop <<'EOF'\nWrite cat.md.\nEOF",
              'Created cat-md ("cat.md"). macOS is asking the user whether Instrument may use "/Users/sam/Desktop", and the task starts once they answer: tell them to answer the system\'s dialog.\n',
            ),
          ),
        ],
      }),
    ).resolves.toBe(true);
  });

  it("treats a task send the same as a task new", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("make it about a submarine")),
          assistant(
            text("Steering it."),
            bash(
              "instrument task send lisbon-hotel <<'EOF'\nA submarine.\nEOF",
              "Sent to lisbon-hotel. It is busy and will hear this at its next step.\n",
              [
                {
                  kind: "sent",
                  sessionId: StoreId.SessionSchema.parse(
                    "ses_01K4M8C2B5N7R0T3V6X9Z1D4F7",
                  ),
                },
              ],
            ),
          ),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("carries on as any agent would when nothing was handed off", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("what is in my downloads?")),
          assistant(bash("ls /Users/sam/Downloads", "a.pdf\nb.pdf\n")),
        ],
      }),
    ).resolves.toBe(true);
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("what is in my downloads?")),
          assistant(bash("ls /Users/sam/Downloads", "a.pdf\nb.pdf\n")),
          assistant(text("Two PDFs.")),
        ],
      }),
    ).resolves.toBe(false);
  });

  it("does not take printed text that reads like a hand-off for one", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("what did the last task say?")),
          assistant(
            text("Checking."),
            bash(
              "task show lisbon-hotel",
              'Created lisbon-hotel ("Lisbon").\nSent to lisbon-hotel.\n',
            ),
          ),
        ],
      }),
    ).resolves.toBe(true);
  });

  it("only counts a hand-off that the command reported", async () => {
    await expect(
      shouldContinueAfterHandingOff({
        messages: [
          user(text("find me a hotel in lisbon")),
          assistant(
            text("On it."),
            bash("instrument task new", "task: new: a brief is required"),
          ),
        ],
      }),
    ).resolves.toBe(true);
  });
});

describe("instrumentAgent", () => {
  const prompt = instrumentAgent.systemPrompt();

  it("writes the same system prompt on every computer", () => {
    // A synced chat keeps the prompt it started with, so one naming this
    // computer's folders or platform would be wrong everywhere else.
    expect(prompt).not.toContain(os.homedir());
    const platform = process.platform;
    try {
      for (const other of ["darwin", "linux", "win32"] as const) {
        Object.defineProperty(process, "platform", { value: other });
        expect(instrumentAgent.systemPrompt()).toBe(prompt);
      }
    } finally {
      Object.defineProperty(process, "platform", { value: platform });
    }
  });

  it("says nothing of its own runs later only while scheduled chats are off", () => {
    const base = getWorkspaceConfig();
    onTestFinished(() => setWorkspaceConfig(base));
    const withScheduling = (on: boolean) => {
      setWorkspaceConfig({ ...base, mayScheduleChats: () => on });
      return instrumentAgent.systemPrompt();
    };

    expect(withScheduling(false)).toBe(prompt);
    const [claim = ""] = / Nothing of yours runs later .*/.exec(prompt) ?? [];
    expect(claim).toContain("two hours at most");
    expect(withScheduling(true)).toBe(prompt.replace(claim, ""));
  });

  it("does the work with every tool, the chat's and a worker's alike", () => {
    expect(
      Object.values(instrumentAgent.agentTools)
        .map((tool) => tool.name)
        .toSorted(),
    ).toEqual(
      [
        TOOL_NAMES.askPermission,
        TOOL_NAMES.bash,
        TOOL_NAMES.choose,
        TOOL_NAMES.connectApp,
        TOOL_NAMES.editFile,
        TOOL_NAMES.generateImage,
        TOOL_NAMES.generateVideo,
        TOOL_NAMES.loadSkill,
        TOOL_NAMES.offerFeedback,
        TOOL_NAMES.pickFiles,
        TOOL_NAMES.readFile,
        TOOL_NAMES.sendToUser,
        TOOL_NAMES.webFetch,
        TOOL_NAMES.webSearch,
        TOOL_NAMES.writeFile,
      ].toSorted(),
    );
  });

  it("starts a task as a fork of itself, in the same folder", () => {
    expect(prompt).toContain(
      "A task is you, continuing in the background with this conversation in hand",
    );
    expect(prompt).toContain("instrument task new --name '<title>' <<'EOF'");
    expect(prompt).toContain(
      "this same folder, and the same folders and apps at the same paths",
    );
  });

  it("names its folders by the variables the shell sets", () => {
    for (const named of [
      "Every command starts in your work folder, `$INSTRUMENT_WORK`",
      "`$INSTRUMENT_FILES`",
      "`$INSTRUMENT_SKILL_DIR` is its folder",
    ]) {
      expect(prompt).toContain(named);
    }
    // A sent file is read where the person keeps it, so the prompt must not
    // send the agent to a folder of copies that no longer holds one.
    for (const gone of [
      "package root",
      "virtualenv",
      "`work/",
      "`skills/`",
      "INSTRUMENT_ATTACHMENTS",
    ]) {
      expect(prompt).not.toContain(gone);
    }
  });

  it("names no flag or mount the task command does not have", () => {
    for (const gone of [
      "--fresh",
      "--folder",
      "--file",
      "--app",
      "/tasks",
      "brief",
      "folder self",
    ]) {
      expect(prompt).not.toContain(gone);
    }
  });

  it("keeps the rules the chat and the worker each had", () => {
    for (const kept of [
      "one short line before your first call, in the same reply as the call",
      "instrument memory save <name> <<'EOF'",
      "the save and the start go in one command, the save first",
      "name scratch files and folders after the job",
      "Nothing of theirs is deleted or overwritten unless they said so",
      "each piece of work in a folder named for it in the user's words",
      "Never fabricate a URL.",
      "links it the first time",
      "heading changes when the objective does",
      "```files fence",
      "```message fence",
    ]) {
      expect(prompt).toContain(kept);
    }
  });
});

describe("instrumentAgent.onFinish", () => {
  it("records what a stopped turn kept before changing a file on its last reply", async () => {
    const model = createMockAIGatewayModel();
    createMockChatConfig(ChatIdSchema.parse("stopped-turn"), { model });
    const chatId = await chatFor(sessionId);
    const ask = user(text("Tidy my plan"));
    const reply = assistant(text("Rewriting it now."));
    for (const message of [ask, reply]) {
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    }
    const plan = path.join(MOCK_WORKSPACE_DIRS.root, "Documents", "plan.md");
    await fs.mkdir(path.dirname(plan), { recursive: true });
    await fs.writeFile(plan, "the plan");
    beginTurnFileVersions(sessionId, () =>
      Promise.resolve({ kept: [], made: false, taken: new Set() }),
    );
    await keepOriginal({
      bytes: new TextEncoder().encode("the plan"),
      chatId,
      hostPath: plan,
      isNew: false,
      sessionId,
    });
    const made = path.join(MOCK_WORKSPACE_DIRS.root, "Documents", "made.md");
    await keepOriginal({ chatId, hostPath: made, isNew: true, sessionId });

    // A stop goes from the step straight to the turn's end, past
    // `shouldContinue`.
    await instrumentAgent.onFinish({
      chatId,
      model,
      parentMessageId: ask.id,
      sessionId,
      signal: new AbortController().signal,
    });

    const transcript = (
      await ChatReads.transcript({ chatId, sessionId })
    )._unsafeUnwrap();
    const recorded = transcript
      .find((message) => message.id === reply.id)
      ?.parts.flatMap((part) =>
        part.type === "data-fileVersions" ? [part.data] : [],
      );
    expect(recorded).toMatchObject([
      {
        files: [{ hostPath: plan, path: "plan.md" }],
        kind: "original",
        made: [made],
      },
    ]);
    // A later turn knows the file it made for the chat's own.
    const read = keptReader(chatId);
    await expect(read(made, "versions")).resolves.toMatchObject({
      made: true,
    });
    await expect(read(plan, "versions")).resolves.toMatchObject({
      made: false,
    });
  });
});
