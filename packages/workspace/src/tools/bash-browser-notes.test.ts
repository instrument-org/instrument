import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { killSessionBackgroundProcesses } from "../lib/background-processes";
import { noteTabCommand } from "../lib/tab-activity";
import { getWorkspaceConfig } from "../lib/workspace-config";
import { type ChatId } from "../schemas/chat-id";
import { type WorkspaceServices } from "../lib/workspace-services";
import { StoreId } from "../schemas/store-id";
import { answerAgentBrowser } from "../test/helpers/agent-browser-runs";
import { answerTabs } from "../test/helpers/answer-tabs";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { runTool } from "../test/helpers/run-tool";
import { browserTargetOf } from "../types";
import { BashTool } from "./bash";

vi.mock("execa");
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
// The least a command waits before it moves to the background.
vi.mock(import("../lib/wait-interrupts"), async (importOriginal) => ({
  ...(await importOriginal()),
  MIN_YIELD_MS: 50,
}));

const model = createMockAIGatewayModel();

describe("what a browser command says of a page that asks for a human check", () => {
  let root: string;
  let chatId: ChatId;
  let sessionId: StoreId.Session;
  let note: string;
  let services: WorkspaceServices;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "bash-browser-notes-"));
    const chatRoot = path.join(root, "tasks", `01k${"abn".padEnd(23, "0")}`);
    await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
    ({ chatId, services } = createMockChatConfigForDir(chatRoot, { model }));
    sessionId = StoreId.newSessionId();
    const targetId = browserTargetOf(StoreId.newTabId());
    noteTabCommand({ tabId: targetId, targetId }, { chatId, sessionId });
    answerTabs(() => ({ refused: "no window" }));
    pageAsksForCheck(Promise.resolve());
    note = `The page in tab ${targetId} on shop.example.com asks for a human-verification check. Only the user can get past it, in the tab: do not retry, solve or work around it.`;
    await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "ok\n" });
  });

  afterEach(async () => {
    await killSessionBackgroundProcesses(sessionId);
    await fs.rm(root, { force: true, recursive: true });
  });

  /** The page asks for the check, which the app sees once `seen` resolves. */
  function pageAsksForCheck(seen: Promise<void>) {
    getWorkspaceConfig().browser.humanCheck = () =>
      seen.then(() => ({
        reason: "challenge",
        url: "https://shop.example.com/cart",
      }));
  }

  async function bash(command: string, yieldMs = 30_000) {
    const input = { command, yieldMs };
    const output = (
      await runTool(
        BashTool,
        {
          chatId,
          input,
          model,
          sessionId,
          signal: new AbortController().signal,
        },
        services,
      )
    )._unsafeUnwrap();
    const read = BashTool.toModelOutput({ input, output, toolCallId: "1" });
    if (read.type !== "text") {
      throw new TypeError(`Expected text output, got ${read.type}`);
    }
    return { output, text: read.value };
  }

  const timesIn = (text: string) => text.split(note).length - 1;

  it.each([
    ["hidden", "agent-browser open https://x.example >/dev/null"],
    ["cut", "agent-browser open https://x.example | cut -c1-60"],
    ["shown", "agent-browser open https://x.example"],
    [
      "in the middle that long output leaves out",
      "seq 1 5000; agent-browser open https://x.example; seq 1 5000",
    ],
  ])("is read once: %s", async (_, command) => {
    const { text } = await bash(`${command}; agent-browser eval 1`);
    expect(timesIn(text)).toBe(1);
  });

  it("ends the output of a call that moved to the background first", async () => {
    let see = () => {};
    pageAsksForCheck(
      new Promise((resolve) => {
        see = resolve;
      }),
    );
    const moved = await bash(
      "agent-browser open https://x.example >/dev/null",
      50,
    );
    expect(moved.output.processId).toBeDefined();
    expect(timesIn(moved.text)).toBe(0);

    see();
    const { text } = await bash(`fg ${moved.output.processId}`);
    expect(timesIn(text)).toBe(1);
  });
});
