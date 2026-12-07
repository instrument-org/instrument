import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { MID_TURN_NOTE } from "./chat/mid-turn";
import { systemNoteBody } from "../model-text/notes/system-note";
import { SKILL_NOTE, TURN_NOTE } from "../model-text/request/turn-notes";
import { cutOffAtOutputLimit, opensTypedTurn, skillNoteDue } from "./turn-note";

const sessionId = StoreId.newSessionId();
const createdAt = new Date("2026-10-07T12:00:00Z");

function message(
  role: "assistant" | "user",
  parts: (
    | "failed"
    | "guide"
    | "loaded"
    | "memory"
    | "midTurn"
    | "noted"
    | "saved"
    | "text"
    | "tool"
    | "wake"
  )[],
  extra: {
    error?: boolean;
    finishReason?: "length" | "stop";
    synthetic?: boolean;
  } = {},
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const meta = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  });
  const built = parts.map((kind): SessionMessagePart.Type => {
    switch (kind) {
      case "midTurn": {
        return {
          data: { text: MID_TURN_NOTE },
          metadata: meta(),
          type: "data-intent",
        };
      }
      case "noted": {
        return {
          data: { kind: "skill", text: SKILL_NOTE },
          metadata: meta(),
          type: "data-requestNote",
        };
      }
      case "text": {
        return { metadata: meta(), state: "done", text: "Hi.", type: "text" };
      }
      case "loaded": {
        return SessionMessagePart.coerce({
          input: { name: "shop" },
          metadata: { ...meta(), toolName: "load_skill" },
          output: {
            content:
              "This skill's folder is `/Users/mac-user/Instrument/Skills/shop`.",
            name: "shop",
          },
          state: "output-available",
          toolCallId: StoreId.ToolCallSchema.parse(
            `call_${StoreId.newPartId()}`,
          ),
          type: "tool-load_skill",
        });
      }
      case "failed":
      case "guide":
      case "memory":
      case "saved":
      case "tool": {
        const command = {
          failed: "python3 read.py",
          guide:
            "instrument app guide beacon <<'EOF'\nList issues by assignee.\nEOF",
          memory: "instrument memory save slack-id <<'EOF'\nU07.\nEOF",
          saved: 'mkdir -p "$INSTRUMENT_WORKSPACE_SKILLS/shop"',
          tool: "ls",
        }[kind];
        return {
          input: { command, explanation: "Working", yieldMs: 1000 },
          metadata: { ...meta(), endedAt: createdAt },
          output: {
            command,
            commands: [command],
            durationMs: 0,
            exitCode: kind === "failed" ? 1 : 0,
            omittedBytes: 0,
            output: "",
          },
          state: "output-available",
          toolCallId: `call-${StoreId.newPartId()}`,
          type: "tool-bash",
        };
      }
      case "wake": {
        return {
          data: {
            events: [
              {
                status: "done",
                sessionId: StoreId.SessionSchema.parse(
                  "ses_01K4M8C2B5N7R0T3V6X9Z1D4F7",
                ),
                title: "Lisbon hotel",
              },
            ],
          },
          metadata: meta(),
          type: "data-taskEvent",
        };
      }
    }
  });
  return role === "user"
    ? {
        id,
        metadata: { createdAt, sessionId },
        parts: built,
        role,
      }
    : {
        id,
        metadata: {
          createdAt,
          finishReason: extra.finishReason ?? "stop",
          modelId: "m",
          providerId: "p",
          sessionId,
          ...(extra.synthetic ? { synthetic: true } : {}),
          ...(extra.error
            ? { error: { kind: "aborted" as const, message: "Aborted" } }
            : {}),
        },
        parts: built,
        role,
      };
}

describe("opensTypedTurn", () => {
  const asked = message("user", ["text"]);

  it.each<[string, SessionMessage.WithParts[], boolean]>([
    ["the first step of a turn the user typed", [asked], true],
    ["a later step", [asked, message("assistant", ["tool"])], false],
    [
      "the retry of a first step that failed",
      [asked, message("assistant", [], { error: true })],
      true,
    ],
    ["a turn a finished task started", [message("user", ["wake"])], false],
    [
      "a message that joined a turn under way",
      [
        asked,
        message("assistant", ["tool"]),
        message("user", ["text", "midTurn"]),
      ],
      false,
    ],
    ["a session with no message yet", [], false],
  ])("%s", (_, messages, expected) => {
    expect(opensTypedTurn(messages)).toBe(expected);
  });

  it("asks for a sentence before any tool", () => {
    expect(systemNoteBody(TURN_NOTE)).toMatchInlineSnapshot(
      `"Before your first tool call, tell the user in a sentence what you are doing. If no tool is needed, just answer."`,
    );
  });
});

describe("cutOffAtOutputLimit", () => {
  const asked = message("user", ["text"]);
  const cutOff = message("assistant", ["text"], { finishReason: "length" });

  it.each<[string, SessionMessage.WithParts[], boolean]>([
    ["a step after a reply that ran out of room", [asked, cutOff], true],
    [
      "a step after a reply that finished",
      [asked, message("assistant", ["text"])],
      false,
    ],
    [
      "a step after a call that ran out of room mid-input",
      [
        asked,
        message("assistant", ["text", "tool"], { finishReason: "length" }),
      ],
      true,
    ],
    [
      "the retry of a step that failed",
      [
        asked,
        message("assistant", ["text"], { error: true, finishReason: "length" }),
      ],
      false,
    ],
    [
      "the turn after the synthetic message that ends the run",
      [
        asked,
        cutOff,
        message("assistant", [], { finishReason: "length", synthetic: true }),
      ],
      false,
    ],
    ["the first step of a turn", [asked], false],
  ])("%s", (_, messages, expected) => {
    expect(cutOffAtOutputLimit(messages)).toBe(expected);
  });
});

describe("skillNoteDue", () => {
  const asked = message("user", ["text"]);
  const step = (
    ...parts: (
      | "failed"
      | "guide"
      | "loaded"
      | "memory"
      | "noted"
      | "saved"
      | "tool"
    )[]
  ) => message("assistant", parts);

  it.each<[string, SessionMessage.WithParts[], boolean]>([
    ["a turn of two calls", [asked, step("tool"), step("tool")], false],
    [
      "a turn of five calls",
      [asked, step("tool", "tool"), step("tool", "tool"), step("tool")],
      true,
    ],
    [
      "a turn whose failed call a later one got past",
      [asked, step("tool"), step("failed"), step("tool")],
      true,
    ],
    [
      "a turn of five calls that wrote an app's guide",
      [asked, step("tool", "tool", "tool", "tool"), step("guide")],
      false,
    ],
    [
      "a turn of five calls that read an app's guide",
      [
        asked,
        step("tool", "tool", "tool", "tool"),
        message("assistant", ["tool"]),
      ],
      true,
    ],
    [
      "a turn of five calls that saved a memory",
      [asked, step("tool", "tool", "tool", "tool"), step("memory")],
      false,
    ],
    [
      "a turn of six calls whose fifth step already carried the note",
      [
        asked,
        step("tool", "tool"),
        step("tool", "tool"),
        step("tool", "noted"),
        step("tool"),
      ],
      false,
    ],
    ["a turn whose last call failed", [asked, step("tool", "failed")], false],
    [
      "a turn of five calls that saved a skill",
      [asked, step("tool", "tool", "tool", "tool"), step("saved")],
      false,
    ],
    [
      "a turn of five calls that worked from a saved skill",
      [asked, step("loaded", "tool"), step("tool", "tool", "tool")],
      false,
    ],
    [
      "a turn that worked from a saved skill and got past a failed call",
      [asked, step("loaded", "failed"), step("tool")],
      true,
    ],
    [
      "calls before the turn's message",
      [step("tool", "tool", "tool", "tool", "tool"), asked],
      false,
    ],
  ])("%s", (_, messages, expected) => {
    expect(skillNoteDue(messages)).toBe(expected);
  });

  it("asks to keep what the job taught, in the place that fits it", () => {
    expect(systemNoteBody(SKILL_NOTE)).toMatchInlineSnapshot(
      `"Nobody typed anything, and this is no reason to end your turn. If this job had you work out how something of the user's works that the next job on it would otherwise work out again, keep it as part of the job, before your final reply: about a connected app, in its guide (\`instrument app guide <slug>\`); a standing fact about the user, as a memory; a way of reading their files or a site that is not an app, as a skill in \`$INSTRUMENT_WORKSPACE_SKILLS\`. Fix the skill you loaded if it was wrong. A lookup the tools already describe, or a slip of your own you fixed (a typo, a wrong flag, a script error), needs nothing kept. Otherwise carry on with the job."`,
    );
  });
});
