import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { applyFeedEvent, TranscriptProjection } from "./feed";
import { savedFilesOf } from "./saved-files";
import { turnsOf } from "./turns-of";

const chatId = ChatIdSchema.parse("2026-12-24-bakery-prices");
const sessionId = StoreId.newSessionId();
const FILES = "/Users/mac-user/Instrument/Files";
const WORK = `/Users/mac-user/.instrument/work/instrument/${chatId}`;

function stored(
  role: "assistant" | "session-context" | "user",
  parts: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): SessionMessage.WithParts {
  const messageId = StoreId.newMessageId();
  // Only the fields the projection and the reader read.
  return {
    id: messageId,
    metadata: { createdAt: new Date(0), sessionId, ...extra },
    parts: parts.map((part) => ({
      ...part,
      metadata: {
        createdAt: new Date(0),
        id: (part.id as string | undefined) ?? StoreId.newPartId(),
        messageId,
        sessionId,
      },
    })),
    role,
  } as unknown as SessionMessage.WithParts;
}

const called = (tool: string, filePath: string) => ({
  input: { filePath },
  output: { filePath, state: "exists" },
  state: "output-available",
  toolCallId: StoreId.newPartId(),
  type: `tool-${tool}`,
});

/** A shell call the disk says made (or deleted) `paths`. */
const ran = (paths: string[], change = "created") => {
  const id = StoreId.newPartId();
  return [
    {
      id,
      input: { command: "python3 x.py" },
      output: { exitCode: 0 },
      state: "output-available",
      toolCallId: StoreId.newPartId(),
      type: "tool-bash",
    },
    {
      data: {
        apps: [],
        counts: [],
        files: paths.map((path) => ({ change, path, via: "disk" })),
        hosts: [],
        settled: true,
        step: id,
      },
      type: "data-stepFacts",
    },
  ];
};

function saved(
  parts: Record<string, unknown>[],
  {
    homeFolder = "/Users/mac-user",
    outputFolder = FILES,
  }: { homeFolder?: string; outputFolder?: string } = {},
) {
  const feed = applyFeedEvent(
    undefined,
    new TranscriptProjection(sessionId, chatId).reset([
      stored("session-context", [], {
        environment: { homeFolder, outputFolder },
      }),
      stored("user", [{ state: "done", text: "Go on", type: "text" }]),
      stored("assistant", parts),
    ]),
  );
  const turn = turnsOf(feed.messages, {
    isRunning: false,
    ...(feed.personFiles && { personFiles: feed.personFiles }),
    sessionId,
  }).at(-1);
  return turn && savedFilesOf(turn, feed.personFiles);
}

describe("the files a stopped turn saved", () => {
  it("are what it wrote where the person keeps theirs", () => {
    expect(
      saved([
        called("read_file", `${FILES}/last-year.xlsx`),
        called("write_file", `${FILES}/plan.md`),
        called("write_file", "./draft.md"),
        ...ran([`${WORK}/compare.py`, `${FILES}/prices.xlsx`, "/tmp/a.csv"]),
      ]),
    ).toEqual([`${FILES}/plan.md`, `${FILES}/prices.xlsx`]);
  });

  it("leave out one its words handed over and one it deleted", () => {
    expect(
      saved([
        ...ran([`${FILES}/a.pdf`, `${FILES}/b.pdf`, `${FILES}/c.pdf`]),
        {
          state: "done",
          text: `Here:\n\n\`\`\`files\n${FILES}/a.pdf\n\`\`\``,
          type: "text",
        },
        ...ran([`${FILES}/b.pdf`], "deleted"),
      ]),
    ).toEqual([`${FILES}/c.pdf`]);
  });

  it("are the folders they are in once there are many", () => {
    expect(
      saved(
        ran([
          `${FILES}/site/index.html`,
          `${FILES}/site/css/a.css`,
          `${FILES}/site/css/b.css`,
          `${FILES}/site/js/a.js`,
        ]),
      ),
    ).toEqual([`${FILES}/site/`]);
  });

  it("find the outer folder of Windows' paths", () => {
    const files = String.raw`C:\Users\windows-user\Instrument\Files`;
    expect(
      saved(
        ran(
          [
            "index.html",
            "a.html",
            String.raw`css\a.css`,
            String.raw`js\a.js`,
          ].map((name) => `${files}\\site\\${name}`),
        ),
        {
          homeFolder: String.raw`C:\Users\windows-user`,
          outputFolder: files,
        },
      ),
    ).toEqual([`${files}\\site/`]);
  });
});
