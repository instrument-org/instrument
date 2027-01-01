import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { killSessionBackgroundProcesses } from "../lib/background-processes";
import { updatePermissionSettings } from "../lib/permissions/rules";
import { noteTabCommand } from "../lib/tab-activity";
import { type ChatId } from "../schemas/chat-id";
import { interruptWaits } from "../lib/wait-interrupts";
import { type WorkspaceServices } from "../lib/workspace-services";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { answerAgentBrowser } from "../test/helpers/agent-browser-runs";
import { answerTabs } from "../test/helpers/answer-tabs";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { runTool } from "../test/helpers/run-tool";
import { usePlaces } from "../test/helpers/use-places";
import { shellPath } from "../lib/workspace-fs-layout";
import { browserTargetOf } from "../types";
import { BashTool } from "./bash";

vi.mock("execa");
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
// The least a command waits before it moves to the background, and how long
// one has to end once a message arrives.
vi.mock(import("../lib/wait-interrupts"), async (importOriginal) => ({
  ...(await importOriginal()),
  MESSAGE_GRACE_MS: 50,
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
    noteTabCommand(
      services.browser,
      { tabId: targetId, targetId },
      { chatId, sessionId },
    );
    answerTabs(services.tabHost, () => ({ refused: "no window" }));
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
    services.browser.humanCheck = () =>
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

  it("follows what failed out of sight, each said once, as the command moves and as it ends", async () => {
    const asks = path.join(root, "asks");
    await fs.mkdir(asks);
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(path.join(root, "workspace")),
      workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
    });
    await updatePermissionSettings((settings) => ({
      ...settings,
      folders: [
        {
          addedAt: new Date(),
          level: "ask",
          path: AbsolutePathSchema.parse(asks),
        },
      ],
    }));
    // A message arrives while the page that opened is being looked over.
    let see = () => {};
    let seen: Promise<void> | undefined;
    await answerAgentBrowser((args) => {
      if (args.includes("click")) {
        const stderr = `Unknown ref: ${args.at(-1)}\n`;
        return { exitCode: 1, stderr, stdout: "" };
      }
      if (args.includes("open")) {
        seen = new Promise((resolve) => {
          see = resolve;
        });
        interruptWaits(sessionId, { from: "user" });
      }
      return { exitCode: 0, stderr: "", stdout: "ok\n" };
    });
    services.browser.humanCheck = async () => {
      await seen;
      return seen && { reason: "challenge", url: "https://shop.example.com" };
    };

    const moved = await bash(
      [
        `rg x ${shellPath(asks)}`,
        "documents nope",
        "agent-browser click @e1",
        "agent-browser open https://x.example",
        "instrument nope",
        "agent-browser click @e2",
      ]
        .map((command) => `${command} >/dev/null 2>&1; `)
        .join("")
        .concat("echo done"),
    );
    see();
    const ended = await bash(`fg ${moved.output.processId}`);
    const shown = (text: string) =>
      text
        .replaceAll(shellPath(asks), "<asks>")
        .replaceAll(/\btab_\w+/g, "<tab>")
        .replaceAll(/(after|Duration:) [\d.]+ (?:ms|seconds?)/g, "$1 <time>")
        .split("<instrument-system-note>")[0];
    expect(shown(moved.text)).toMatchInlineSnapshot(`
      "The user sent you a message while this was running, so it moved to the background after <time> for you to read the message. It was not stopped and is still running.
      Process id: bg_1

      No output yet.

      Not read, though the output does not show it, so this call says nothing about what is there:
      rg: <asks>: Permission denied
      "<asks>" needs the person's yes. If the work needs it, ask for "<asks>" with ask_permission.

      \`documents\` exited 2, and the output does not show its error: unknown subcommand nope

      \`click @e1\` failed: Unknown ref: @e1

      "
    `);
    expect(shown(ended.text)).toMatchInlineSnapshot(`
      "Exit code: 0

      Command output:

      bg_1 finished with exit code 0 after <time>.

      done

      \`instrument\` exited 1, and the output does not show its error: unknown command "nope".

      \`click @e2\` failed: Unknown ref: @e2

      The page in tab <tab> on shop.example.com asks for a human-verification check. Only the user can get past it, in the tab: do not retry, solve or work around it. In a chat, hand them the tab with \`instrument window wait <tab> --title '<what to do>' --reason '<why>'\`; a task ends saying what it needs.

      Duration: <time>"
    `);
  });
});
