import fs from "node:fs/promises";
import path from "node:path";

import { type ModelMessage } from "ai";
import { expect, it, onTestFinished } from "vitest";

import { type AnyAgent } from "../agents/types";
import { ChatIdSchema } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { STUB_TRASH } from "../test/helpers/stub-trash";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { addChildTask } from "./chat/children";
import { setChatProject } from "./chat/chats";
import { createProject } from "./chat/projects";
import { saveNote, type WakePart } from "./chat/wake-queue";
import { ensureChatSession } from "./create-session";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { newMessage } from "./new-message";
import { prepareModelMessages } from "./prepare-model-messages";
import { type LayoutRead, type LayoutTab } from "../schemas/group-layout";
import { SESSION_CONTEXT_VERSION } from "./session-baseline";
import { workspacePlaces } from "./workspace-places";

/**
 * What stands when a session's window rolls over still stands after it,
 * whichever message is the newest: driven through the real writers of a
 * person's message, a wake and a task's assignment, so what each carries is
 * what it carries in the app.
 */

const model = createMockAIGatewayModel({ contextLength: 1000 });

const PROJECT_RULE = "Never change the original scans.";
const WORKSPACE_RULE = "Write in British English.";
const MEMORY = "Prefers metric units.";

const ANSWERED: WakePart = {
  data: {
    answer: { replies: [{ picked: ["Blue"] }] },
    partId: StoreId.newPartId(),
    questions: ["Which cover?"],
  },
  type: "data-questionAnswer",
};

/** A chat filed in a project, with a rule in its folder, one in the workspace and a memory. */
async function standingChat(name: string) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name), {
    model,
  });
  const root = workspacePlaces().rootDir;
  await writeWorkspaceRecord(root);
  const chatSession = (await ensureChatSession(chatId))._unsafeUnwrap().id;
  const folder = path.join(root, name);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "AGENTS.md"), PROJECT_RULE);
  await fs.writeFile(path.join(root, "AGENTS.md"), WORKSPACE_RULE);
  await saveMemory(memoryDir(), { name: "units", text: MEMORY });
  onTestFinished(async () => {
    await fs.rm(path.join(root, "AGENTS.md"));
    await forgetMemory(memoryDir(), "units", { trash: STUB_TRASH });
  });
  const project = await createProject({ folder, name });
  await setChatProject(chatId, project.id);

  const write = async (
    sessionId: StoreId.Session,
    message: Pick<
      Parameters<typeof newMessage>[0],
      "fromChat" | "layout" | "prompt" | "startedFrom" | "viewing"
    >,
  ) => {
    const written = (
      await newMessage({
        chatId,
        modelURI: model.uri,
        services,
        sessionId,
        ...message,
      })
    )._unsafeUnwrap();
    if (!written || !("role" in written)) {
      throw new Error("expected a message");
    }
    (await ChatWrites.saveMessageWithParts(written, chatId))._unsafeUnwrap();
    return written;
  };

  /** Model turns that fill the window. */
  const work = async (sessionId: StoreId.Session, turns = 4) => {
    let last: StoreId.Message | undefined;
    for (let turn = 0; turn < turns; turn++) {
      const id = StoreId.newMessageId();
      last = id;
      const message: SessionMessage.AssistantWithParts = {
        id,
        metadata: {
          createdAt: new Date(),
          finishReason: "stop",
          modelId: model.canonicalId,
          providerId: "mock",
          sessionId,
          usage: {
            inputTokenDetails: {
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              noCacheTokens: 900,
            },
            inputTokens: 900,
            outputTokenDetails: { reasoningTokens: 0, textTokens: 0 },
            outputTokens: 0,
            totalTokens: 900,
          },
        },
        parts: [
          {
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: id,
              sessionId,
            },
            state: "done",
            text: `Worked on page ${turn}.`,
            type: "text",
          },
        ],
        role: "assistant",
      };
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    }
    return last;
  };

  const request = async (sessionId: StoreId.Session) =>
    (
      await prepareModelMessages({
        agent: agentFor(),
        chatId,
        model,
        services,
        sessionId,
        signal: AbortSignal.timeout(30_000),
      })
    )
      ._unsafeUnwrap()
      .map(textOf)
      .join("\n---\n");

  const isRolledOver = async (sessionId: StoreId.Session) =>
    (await ChatReads.session({ chatId, sessionId }))._unsafeUnwrap()
      .rolledOverAfterMessageId !== undefined;

  return {
    chatId,
    chatSession,
    isRolledOver,
    request,
    wake: (part: WakePart) => saveNote(chatId, chatSession, part, { services }),
    work,
    write,
  };
}

/** An agent whose opening context holds nothing the notes say. */
function agentFor(): AnyAgent {
  return {
    agentTools: {},
    getMessages: ({ sessionId }) => {
      const id = StoreId.newMessageId();
      const createdAt = new Date();
      return Promise.resolve([
        {
          id,
          metadata: {
            agentName: "instrument" as const,
            contextVersion: SESSION_CONTEXT_VERSION,
            createdAt,
            realRole: "system" as const,
            sessionId,
          },
          parts: [
            {
              metadata: {
                createdAt,
                id: StoreId.newPartId(),
                messageId: id,
                sessionId,
              },
              text: "You are a helpful agent.",
              type: "text" as const,
            },
          ],
          role: "session-context" as const,
        },
      ]);
    },
    getTools: () => Promise.resolve([]),
    name: "instrument",
    onFinish: () => Promise.resolve(),
    onJoin: () => Promise.resolve(),
    onStart: () => Promise.resolve(),
    shouldContinue: () => Promise.resolve(true),
    systemPrompt: () => "You are a helpful agent.",
  };
}

function textOf(message: ModelMessage): string {
  return typeof message.content === "string"
    ? message.content
    : message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
}

/** The chat beside the pages `titles` names, as its window reads its group. */
function layoutOf(...titles: string[]): LayoutRead {
  const tabs: LayoutTab[] = [
    {
      address: "instrument://chat/this",
      id: "tab_chat",
      isThisChat: true,
      isUp: true,
      kind: "chat",
      title: "Covers",
    },
    ...titles.map((title) => ({
      address: `https://example.com/${title}`,
      id: `tab_${title}`,
      kind: "website" as const,
      title,
    })),
  ];
  return {
    layout: { focused: 0, group: { id: "group_a" }, sides: [{ tabs }] },
    movedIn: {},
    movedOut: {},
  };
}

const RULES = [PROJECT_RULE, WORKSPACE_RULE, MEMORY];

/** Which of the standing rules a request has. */
const rulesIn = (request: string) =>
  RULES.filter((rule) => request.includes(rule));

it("keeps what stands when a card's answer is the newest message", async () => {
  const chat = await standingChat("cut-at-answer");
  await chat.write(chat.chatSession, { prompt: "Make a cover." });
  expect(rulesIn(await chat.request(chat.chatSession))).toEqual(RULES);
  await chat.work(chat.chatSession);
  await chat.wake(ANSWERED);

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("Make a cover.");
  expect(rulesIn(after)).toEqual(RULES);
});

it("keeps what stands in a task", async () => {
  const chat = await standingChat("cut-in-task");
  await chat.write(chat.chatSession, { prompt: "Make a cover." });
  const forkedAt = await chat.work(chat.chatSession, 1);
  const task = await addChildTask(chat.chatId, {
    createdAt: new Date(),
    forkedAtMessageId: forkedAt,
    id: StoreId.newSessionId(),
    title: "Clean the scans",
    updatedAt: new Date(),
  });
  await chat.write(task.id, {
    fromChat: { kind: "assignment", text: "Clean the scans." },
    prompt: "",
  });
  expect(rulesIn(await chat.request(task.id))).toEqual(RULES);
  await chat.work(task.id);

  const after = await chat.request(task.id);

  expect(await chat.isRolledOver(task.id)).toBe(true);
  expect(after).toContain("Clean the scans.");
  expect(rulesIn(after)).toEqual(RULES);
});

it("keeps what the person picked for an earlier message", async () => {
  const chat = await standingChat("cut-after-picks");
  await chat.write(chat.chatSession, {
    prompt: "Compare these two and keep the second one's layout.",
    viewing: {
      chosen: [
        { kind: "file", name: "spring.pdf", path: "/tmp/spring.pdf" },
        { kind: "file", name: "autumn.pdf", path: "/tmp/autumn.pdf" },
      ],
      links: [{ title: "Paper sizes", url: "https://example.com/sizes" }],
      screen: "conversation",
    },
  });
  await chat.work(chat.chatSession);
  await chat.write(chat.chatSession, { prompt: "Carry on." });

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("Compare these two");
  expect(after).toContain("/tmp/spring.pdf");
  expect(after).toContain("https://example.com/sizes");
});

it("keeps a long request when a card's answer is the newest message", async () => {
  const chat = await standingChat("cut-long-request");
  await chat.write(chat.chatSession, {
    prompt: `Find the error in this log. ${"line ".repeat(10_000)}`,
  });
  await chat.work(chat.chatSession);
  await chat.wake(ANSWERED);

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("Find the error in this log.");
});

it("tells the tabs whole, though the newest message told only what changed in them", async () => {
  const chat = await standingChat("cut-with-tabs");
  await chat.write(chat.chatSession, {
    layout: layoutOf("sizes"),
    prompt: "Make a cover.",
  });
  await chat.work(chat.chatSession);
  await chat.write(chat.chatSession, {
    layout: layoutOf("sizes", "fonts"),
    prompt: "Use this font.",
  });

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("[tab_sizes]");
  expect(after).toContain("[tab_fonts]");
});

it("still says which words another chat's agent wrote", async () => {
  const chat = await standingChat("cut-started-from-chat");
  await chat.write(chat.chatSession, {
    prompt: "Clean the scans and send them to the printer.",
    startedFrom: {
      chat: ChatIdSchema.parse("asking-chat"),
      title: "Spring covers",
    },
  });
  await chat.work(chat.chatSession);
  await chat.write(chat.chatSession, { prompt: "Carry on." });

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("They did not type it");
});

it("keeps what the person ticked and which disk is low", async () => {
  const chat = await standingChat("cut-after-ticks");
  const asked = await chat.write(chat.chatSession, { prompt: "Go on." });
  const placed = () => ({
    createdAt: new Date(),
    id: StoreId.newPartId(),
    messageId: asked.id,
    sessionId: chat.chatSession,
  });
  for (const part of [
    {
      data: {
        items: [
          {
            checked: true,
            item: "Book the printer",
            part: StoreId.newPartId(),
          },
        ],
      },
      metadata: placed(),
      type: "data-checklistTicks" as const,
    },
    {
      data: {
        disks: [{ folder: "/tmp", free: 1e9, low: true, total: 1e12 }],
      },
      metadata: placed(),
      type: "data-diskSpace" as const,
    },
  ]) {
    (await ChatWrites.savePart(part, chat.chatId))._unsafeUnwrap();
  }
  await chat.work(chat.chatSession);
  await chat.wake(ANSWERED);

  const after = await chat.request(chat.chatSession);

  expect(await chat.isRolledOver(chat.chatSession)).toBe(true);
  expect(after).toContain("Book the printer");
  expect(after).toContain("is low on space");
});
