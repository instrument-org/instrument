import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatIdSchema } from "../../src/schemas/chat-id";
import { StoreId } from "../../src/schemas/store-id";
import { BashTool } from "../../src/tools/bash";
import { readAgentUsage } from "./agent-usage";

let root = "";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-usage-"));
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

async function log(chat: string, lines: unknown[]) {
  await fs.mkdir(path.join(root, chat), { recursive: true });
  await fs.writeFile(
    path.join(root, chat, "ses_a.jsonl"),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"t":"par`,
  );
}

const bash = (
  minute: number,
  command: string,
  output: object,
  toolCallId = `call_${minute}`,
) => {
  const at = `2026-12-10T10:0${minute}:00.000Z`;
  return {
    at,
    part: {
      input: { command },
      metadata: { createdAt: at, id: `prt_${minute}`, messageId: "msg_b" },
      output,
      state: "output-available",
      toolCallId,
      type: "tool-bash",
    },
    t: "part",
  };
};

const failedClick = {
  exitCode: 1,
  ran: [
    {
      count: 2,
      failed: 1,
      name: "agent-browser",
      stderr: '✗ "Pay now" is covered by @e12\n',
    },
  ],
};

it("counts failures, and what the agent did after each note", async () => {
  await log("one", [
    bash(1, "agent-browser click @e1", failedClick),
    bash(2, "agent-browser open a.test", {
      exitCode: 0,
      pageAfter: "a page",
      ran: [
        { count: 1, name: "agent-browser" },
        { count: 1, exitCode: 1, failed: 1, name: "rg" },
      ],
    }),
    // Written again as the call ends; the last line is the call.
    bash(3, "agent-browser snapshot", {}),
    bash(3, "agent-browser snapshot", {
      exitCode: 0,
      ran: [{ count: 1, name: "agent-browser" }],
    }),
  ]);
  const usage = await readAgentUsage([root]);
  expect(usage.programs).toEqual([
    {
      chats: 1,
      failed: 1,
      name: "agent-browser",
      refused: 0,
      silent: 0,
      total: 4,
    },
    { chats: 1, failed: 0, name: "rg", refused: 0, silent: 1, total: 1 },
  ]);
  expect(usage.tools).toEqual([
    { chats: 1, failed: 1, name: "bash", refused: 0, silent: 0, total: 3 },
  ]);
  expect(usage.errors).toEqual([
    {
      chats: 1,
      count: 1,
      message: "✗ <text> is covered by <id>",
      program: "agent-browser",
    },
  ]);
  expect(usage.notes).toMatchObject([
    { name: "(every call)", total: 3 },
    {
      name: "result pageAfter",
      next: [{ share: 1, step: "agent-browser snapshot" }],
      total: 1,
    },
  ]);
});

it("counts what a bash result tells the model beside its output, and nothing stored for the app alone", async () => {
  type Output = Parameters<typeof BashTool.toModelOutput>[0]["output"];
  const picture = {
    base64Data: "iVBORw0KGgo=",
    height: 800,
    mimeType: "image/png",
    viewHeight: 800,
    viewWidth: 1280,
    width: 1280,
  };
  const beside = {
    appBesides: ["[canvas sent a file, saved to .tool-output/canvas.png]"],
    appGuides: [{ app: "canvas", hash: "a1" }],
    appWaits: [{ app: "canvas", calls: 1, longestMs: 4000, why: "paused" }],
    asks: ["ask_1"],
    browserFailures: {
      failed: [{ command: "click @e1", error: "Unknown ref: e1" }],
      more: 0,
    },
    browserNews: ["The page opened a popup."],
    browserSkill: {
      content: "Use refs.",
      contentTruncated: false,
      name: "agent-browser",
      origin: "external",
    },
    chatMessagesSent: [
      {
        chat: ChatIdSchema.parse("01k00000000000000000000000"),
        text: "Water the beds",
        title: "Garden",
      },
    ],
    connectionDrops: [{ end: 2000, start: 1000 }],
    diskSpace: [{ folder: "/work", free: 1024, total: 4096 }],
    handOffs: [{ kind: "created", sessionId: StoreId.newSessionId() }],
    hiddenErrors: {
      failed: [{ error: "rg: beds: not found", exitCode: 2, name: "rg" }],
      more: 0,
    },
    jobsEnded: ["bg_1 finished with exit code 3."],
    pageAfter: { after: "click", kind: "unchanged", text: "" },
    pageDownloads: ["The page downloaded seeds.pdf."],
    ran: [{ count: 1, name: "rg", source: "bundled" }],
    repoInstructions: [{ content: "Rotate crops.", file: "beds/AGENTS.md" }],
    screenshot: picture,
    stderr: "rg: beds: not found",
    tabPlace: { after: "open", place: "up", shown: true, tab: "tab_1" },
    unshownRefusals: ["rg: ~/Desktop: Permission denied"],
    windowPicture: picture,
  } satisfies Partial<Output>;
  const output: Output = {
    command: "rg water beds",
    commands: ["rg"],
    durationMs: 0,
    exitCode: 0,
    omittedBytes: 0,
    output: "",
    ...beside,
  };
  const read = (each: Output) =>
    JSON.stringify(
      BashTool.toModelOutput({
        input: { command: each.command, yieldMs: 1 },
        output: each,
        toolCallId: "call_1",
      }),
    );
  const told = Object.keys(beside).filter(
    (name) => read({ ...output, [name]: undefined }) !== read(output),
  );
  expect(told).toContain("hiddenErrors");

  await log("one", [bash(1, output.command, output)]);
  const counted = (await readAgentUsage([root])).notes
    .map(({ name }) => name)
    .filter((name) => name.startsWith("result "))
    .map((name) => name.slice("result ".length));
  expect(counted.sort()).toEqual(told.sort());
});

it("counts a standing picture only where the model was told it", async () => {
  const picture = (minute: number, project: { name: string } | null) => {
    const at = `2026-12-10T10:0${minute}:00.000Z`;
    return {
      at,
      part: {
        data: { project },
        metadata: { createdAt: at, id: `prt_${minute}`, messageId: "msg_a" },
        type: "data-project",
      },
      t: "part",
    };
  };
  await log("one", [
    // Empty before anything was said, and then the same twice.
    picture(1, null),
    picture(2, { name: "Garden" }),
    picture(3, { name: "Garden" }),
    picture(4, null),
    picture(5, { name: "Garden" }),
  ]);
  const usage = await readAgentUsage([root]);
  expect(usage.notes).toMatchObject([{ name: "project", total: 3 }]);
});

it("counts a call a branched chat carries over once", async () => {
  await log("one", [bash(1, "agent-browser click @e1", failedClick)]);
  await log("two", [bash(1, "agent-browser click @e1", failedClick, "call_9")]);
  const usage = await readAgentUsage([root]);
  expect(usage.tools).toMatchObject([{ failed: 1, total: 1 }]);
});

it("keeps to the dates it is given", async () => {
  await log("one", [
    bash(1, "agent-browser click @e1", failedClick),
    bash(5, "agent-browser snapshot", { exitCode: 0 }),
  ]);
  const usage = await readAgentUsage([root], { since: "2026-12-10T10:03" });
  expect(usage.tools).toMatchObject([{ failed: 0, total: 1 }]);
});

it("lists what a tool outside the shell failed with", async () => {
  const at = "2026-12-10T10:00:00.000Z";
  await log("one", [
    {
      at,
      part: {
        errorText: "No image model answered in 30 seconds",
        input: {},
        metadata: { createdAt: at },
        state: "output-error",
        toolCallId: "call_1",
        type: "tool-generate_image",
      },
      t: "part",
    },
  ]);
  const usage = await readAgentUsage([root]);
  expect(usage.errors).toEqual([
    {
      chats: 1,
      count: 1,
      message: "No image model answered in # seconds",
      program: "generate_image",
    },
  ]);
});
