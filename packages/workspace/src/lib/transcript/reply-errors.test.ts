import { describe, expect, it } from "vitest";

import {
  STOPPED_TOOL_CALL_ERROR_TEXT,
  TIMED_OUT_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import {
  type TranscriptMessage,
  transcriptMessage,
} from "./transcript-message";
import { repliesOf, turnsOf } from "./turns-of";

const sessionId = StoreId.newSessionId();
const at = (seconds: number) => new Date(seconds * 1000);

function message(
  role: "assistant" | "user",
  seconds: number,
  parts: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): TranscriptMessage {
  const id = StoreId.newMessageId();
  const light = transcriptMessage({
    id,
    metadata: {
      createdAt: at(seconds),
      sessionId,
      ...(role === "assistant" && {
        finishedAt: at(seconds + 2),
        modelId: "a-model",
        providerId: "p",
      }),
      ...extra,
    },
    parts: parts.map((part) => ({
      ...part,
      metadata: {
        createdAt: at(seconds),
        endedAt: at(seconds + 1),
        id: StoreId.newPartId(),
        messageId: id,
        sessionId,
        startedAt: at(seconds),
      },
    })),
    role,
    // Only the fields the transcript reads.
  } as unknown as SessionMessage.WithParts);
  if (!light) {
    throw new Error("Not a transcript message");
  }
  return light;
}

const words = (text: string) => ({ state: "done", text, type: "text" });
const bash = (command: string, output: Record<string, unknown>) => ({
  input: { command },
  output,
  state: "output-available",
  type: "tool-bash",
});
const ended = (errorText: string) => ({
  errorText,
  input: { command: "sleep 100" },
  state: "output-error",
  type: "tool-bash",
});
const ran = (name: string, exitCode: number, stderr?: string) => ({
  exitCode: 0,
  output: "",
  ran: [
    {
      count: 1,
      exitCode,
      failed: 1,
      name,
      source: "bundled",
      ...(stderr && { stderr }),
    },
  ],
});

/** The errors behind the one reply these assistant messages make. */
function errorsOf(...replies: TranscriptMessage[]) {
  const turns = turnsOf([message("user", 0, [words("Do it")]), ...replies], {
    isRunning: false,
  });
  return [...repliesOf(turns).ends.values()].flatMap((end) => end.errors ?? []);
}
const step = (part: Record<string, unknown>) =>
  errorsOf(
    message("assistant", 10, [part]),
    message("assistant", 20, [words("Done.")]),
  );

const busy = {
  classification: "rate-limit",
  kind: "api-call",
  message: "Overloaded",
  name: "x",
  statusCode: 529,
  url: "u",
};

describe("replyErrorsOf", () => {
  it("lists a request that was tried again and a command that failed, in order", () => {
    expect(
      errorsOf(
        message("assistant", 5, [], { error: busy }),
        message("assistant", 10, [
          bash("instrument app sheets read", {
            exitCode: 2,
            output: "",
            stderr: "Unknown option --sheet",
          }),
        ]),
        message("assistant", 20, [words("Done.")]),
      ),
    ).toMatchObject([
      {
        afterMs: 5000,
        lastedMs: 2000,
        said: "Overloaded",
        title: "Retried: rate limit (529)",
      },
      {
        afterMs: 10_000,
        asked: "instrument app sheets read",
        lastedMs: 1000,
        said: "Unknown option --sheet",
        title: "Command failed (exit 2)",
      },
    ]);
  });

  it("leaves out a request whose error has a card", () => {
    const failed = { ...busy, classification: "auth" };
    expect(errorsOf(message("assistant", 5, [], { error: failed }))).toEqual(
      [],
    );
  });

  it.each([
    ["a stop", "manual", 0],
    ["a time-out that was tried again", "timeout", 1],
  ])("counts %s as %s errors", (_case, reason, count) => {
    const error = { kind: "aborted", message: "Aborted", reason };
    expect(
      errorsOf(
        message("assistant", 5, [], { error }),
        message("assistant", 10, [words("Done.")]),
      ),
    ).toHaveLength(count);
  });

  it("counts a command that failed behind a pipe", () => {
    expect(
      step(bash("instrument tabs | head", ran("instrument", 3, "No such tab"))),
    ).toMatchObject([
      { said: "No such tab", title: "instrument failed (exit 3)" },
    ]);
  });

  it.each([
    ["a search with no match", ran("rg", 1), 0],
    ["a search that could not read", ran("rg", 2, "No such file"), 1],
    ["another program's silent 1", ran("agent-browser", 1), 1],
  ])("behind a pipe, counts %s right", (_case, output, count) => {
    expect(step(bash("x | head", output))).toHaveLength(count);
  });

  it("counts a call that ran out of time, and not one that was stopped", () => {
    expect(step(ended(TIMED_OUT_TOOL_CALL_ERROR_TEXT))).toHaveLength(1);
    expect(step(ended(STOPPED_TOOL_CALL_ERROR_TEXT))).toEqual([]);
  });

  it("leaves out a permission the app refused with a reason, and counts one without", () => {
    const refused = (why?: string) => ({
      input: { kind: "folder", target: "/Library" },
      output: { state: "refused", ...(why && { why }) },
      state: "output-available",
      type: "tool-ask_permission",
    });
    expect(step(refused("That folder is protected."))).toEqual([]);
    expect(step(refused())).toHaveLength(1);
  });
});
