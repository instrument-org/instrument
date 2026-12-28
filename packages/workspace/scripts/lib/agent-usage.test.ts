import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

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
