import { SYNTHETIC_MODEL_ID } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { MID_TURN_NOTE } from "../chat/mid-turn";
import { foldedActivityLines } from "./activity-lines";
import { cardsOf, workCardOf, workCardTurnOf } from "./work-card";
import {
  type TranscriptMessage,
  transcriptMessage,
} from "./transcript-message";
import {
  FOLD_WAIT_MS,
  imageCardOf,
  isTurnFolded,
  type Turn,
  repliesOf,
  turnAsShown,
  turnsOf,
  type TurnsCache,
  firstSearched,
} from "./turns-of";

const sessionId = StoreId.newSessionId();
let clock = Date.parse("2026-11-05T12:00:00Z");
const tick = (ms = 1000) => new Date((clock += ms));
const meta = (messageId: StoreId.Message) => ({
  createdAt: tick(),
  id: StoreId.newPartId(),
  messageId,
  sessionId,
});

function message(
  role: "assistant" | "user",
  build: (id: StoreId.Message) => SessionMessagePart.Type[],
  extra: Record<string, unknown> = {},
): TranscriptMessage {
  const id = StoreId.newMessageId();
  const metadata = {
    createdAt: tick(),
    sessionId,
    ...(role === "assistant"
      ? { finishedAt: tick(0), modelId: "m", providerId: "p" }
      : {}),
    ...extra,
  };
  const stored = { id, metadata, parts: build(id), role };
  // A stored message as the store hands it back; only the fields read here.
  const light = transcriptMessage(
    stored as unknown as SessionMessage.WithParts,
  );
  if (!light) {
    throw new Error("Not a transcript message");
  }
  return light;
}

const said = (
  id: StoreId.Message,
  text: string,
  state: "done" | "streaming" = "done",
) =>
  ({
    metadata: meta(id),
    state,
    text,
    type: "text",
  }) as SessionMessagePart.Type;

const typed = (text: string) => message("user", (id) => [said(id, text)]);

/** A sign-in on a call's card, as `connect_app` records it. */
const asked = (slug: string) => ({
  kind: "sign-in",
  name: slug,
  slug,
  state: "asked",
});

function call(
  id: StoreId.Message,
  tool: string,
  input: Record<string, unknown>,
  output: unknown = { state: "success" },
  state:
    | "input-available"
    | "input-streaming"
    | "output-available"
    | "output-error" = "output-available",
): SessionMessagePart.Type {
  const startedAt = tick();
  return {
    input,
    metadata: {
      ...meta(id),
      startedAt,
      ...(state === "output-available" ? { endedAt: tick() } : {}),
    },
    ...(state === "output-available" ? { output } : {}),
    state,
    toolCallId: StoreId.newPartId(),
    type: `tool-${tool}`,
  } as unknown as SessionMessagePart.Type;
}

/**
 * A shell call and its facts, which say it drove a page as the browser bridge
 * recorded at its commands' start.
 */
function drove(
  id: StoreId.Message,
  input: { activity?: string; command: string },
  page: { changesPage: boolean; url?: string },
  output: unknown = { exitCode: 0 },
): SessionMessagePart.Type[] {
  const bash = call(id, "bash", input, output);
  return [
    bash,
    {
      data: {
        apps: [],
        counts: [],
        files: [],
        hosts: [],
        page,
        settled: true,
        step: bash.metadata.id,
      },
      metadata: meta(id),
      type: "data-stepFacts",
    } as SessionMessagePart.Type,
  ];
}

const shape = (turn: Turn) =>
  turn.rows.map((row) => {
    switch (row.kind) {
      case "activity": {
        return `activity: ${row.title ?? "(unnamed)"} x${row.steps.length.toString()}`;
      }
      case "text": {
        return `text: ${row.part.text}`;
      }
      case "task": {
        return "task";
      }
      default: {
        return row.kind;
      }
    }
  });

describe("turnsOf", () => {
  it("keeps a wake inside the turn it carries on", () => {
    const turns = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "web_search", { activity: "Looking", query: "x" }),
        ]),
        message("user", (id) => [
          {
            data: { answer: "allowed", kind: "app", target: "notion" },
            metadata: meta(id),
            type: "data-permissionAnswer",
          } as SessionMessagePart.Type,
        ]),
        message("assistant", (id) => [said(id, "All done.")]),
      ],
      { isRunning: false },
    );
    expect(turns).toHaveLength(1);
    expect(turns.map(shape)).toMatchInlineSnapshot(`
      [
        [
          "activity: Looking x1",
          "note",
          "text: All done.",
        ],
      ]
    `);
  });

  it("opens a turn with files chosen on a card, naming the card", () => {
    const picked = { ask: "part-1", card: "pick", of: "photos" } as const;
    const [turn] = turnsOf(
      [
        message("user", (id) => [
          {
            data: {
              files: [
                {
                  filename: "receipt.jpg",
                  filePath: "attachments/receipt.jpg",
                  mimeType: "image/jpeg",
                  modifiedAt: 0,
                  size: 3,
                },
              ],
              picked,
            },
            metadata: meta(id),
            type: "data-attachments",
          } as SessionMessagePart.Type,
        ]),
      ],
      { isRunning: true },
    );
    expect(turn?.opener?.picked).toEqual(picked);
    expect(turn?.opener?.files.map((file) => file.filename)).toEqual([
      "receipt.jpg",
    ]);
  });

  it("opens a turn with a page sent without words, and none with a wake that only says what is on screen", () => {
    const viewing = (data: Record<string, unknown>) =>
      message("user", (id) => [
        {
          data: { screen: "conversation", ...data },
          metadata: meta(id),
          type: "data-viewContext",
        } as SessionMessagePart.Type,
      ]);
    const page = {
      kind: "page",
      title: "Sourdough hours",
      url: "https://bakery.example/hours",
    };
    const turns = turnsOf(
      [
        typed("Compare these"),
        message("assistant", (id) => [call(id, "web_search", { query: "x" })]),
        viewing({}),
        viewing({ attached: [] }),
        viewing({ attached: [page] }),
      ],
      { isRunning: false },
    );
    expect(turns.map((turn) => turn.opener?.chips)).toEqual([[], [page]]);
  });

  it("gathers a run of calls into one row, named by its newest named call", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "bash",
            { activity: "Reading", command: "ls" },
            { exitCode: 0 },
          ),
          call(
            id,
            "bash",
            { activity: "Reading", command: "pwd" },
            { exitCode: 0 },
          ),
          call(
            id,
            "bash",
            { activity: "Writing", command: "date" },
            { exitCode: 0 },
          ),
          call(id, "bash", { command: "whoami" }, { exitCode: 0 }),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Writing x4",
      ]
    `);
  });

  it("keeps each opened call's own line when a newer name joins the run", () => {
    const run = (calls: Record<string, string>[]) => {
      const [turn] = turnsOf(
        [
          typed("Make the page"),
          message("assistant", (id) =>
            calls.map((input) =>
              call(id, "bash", { command: "ls", ...input }, { exitCode: 0 }),
            ),
          ),
        ],
        { isRunning: true },
      );
      const row = turn?.rows.find((each) => each.kind === "activity");
      return (
        row?.kind === "activity" &&
        foldedActivityLines(row).lines.map((line) =>
          line.kind === "call" ? line.label : line.part.text,
        )
      );
    };
    const building = [
      { activity: "Building the page", explanation: "Loading instructions" },
      { activity: "Building the page", explanation: "Finding sources" },
    ];
    expect(run(building)).toEqual(["Loading instructions", "Finding sources"]);
    expect(
      run([
        ...building,
        { activity: "Checking the page", explanation: "Opening the browser" },
        // Handoff notes and the like carry a name and no words of their own.
        { activity: "Saving notes" },
      ]),
    ).toEqual([
      "Loading instructions",
      "Finding sources",
      "Opening the browser",
      "Saving notes",
    ]);
  });

  it("takes the words said between calls into the run's row, and keeps the last words as the reply", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Reading" }, { exitCode: 0 }),
          said(id, "Halfway there."),
          call(id, "bash", { activity: "Writing" }, { exitCode: 0 }),
          said(id, "Done."),
        ]),
      ],
      { isRunning: false },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Writing x2",
        "text: Done.",
      ]
    `);
    const [row] = turn?.rows ?? [];
    expect(
      row?.kind === "activity" &&
        row.said.map(({ before, part }) => [before, part.text]),
    ).toEqual([[1, "Halfway there."]]);
  });

  it("keeps the words before a call the run stopped on as the reply, folding the work above them", () => {
    const [turn] = turnsOf(
      [
        typed("Print it"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Making" }, { exitCode: 0 }),
          said(id, "Here is the sheet."),
          call(id, "bash", { activity: "Printing" }, { exitCode: 0 }),
        ]),
        message("user", (id) => [
          {
            data: { file: "/a.pdf", result: "printed" },
            metadata: meta(id),
            type: "data-printAnswer",
          } as SessionMessagePart.Type,
        ]),
        message("assistant", (id) => [said(id, "It printed.")]),
      ],
      { isRunning: false },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Making x1",
        "text: Here is the sheet.",
        "activity: Printing x1",
        "note",
        "text: It printed.",
      ]
    `);
    expect(
      turn?.rows
        .filter((row) => turn.foldedRowIds.has(row.id))
        .map((row) => row.kind),
    ).toEqual(["activity"]);
  });

  it("keeps a corrected reply in view above its follow-up, folding the correction's steps with the work", () => {
    const [turn] = turnsOf(
      [
        typed("Plan a weekend"),
        message(
          "assistant",
          (id) => [
            call(id, "bash", { activity: "Making the page" }, { exitCode: 0 }),
          ],
          { finishReason: "tool-calls" },
        ),
        message("assistant", (id) => [said(id, "Chattanooga is the pick.")], {
          finishReason: "stop",
        }),
        // The step the end-of-turn check asks for; its note is a developer's
        // and never read back.
        message("assistant", (id) => [
          call(id, "bash", { activity: "Finding the page" }, { exitCode: 0 }),
          said(id, "Here is the page."),
        ]),
      ],
      { isRunning: false },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Making the page x1",
        "text: Chattanooga is the pick.",
        "activity: Finding the page x1",
        "text: Here is the page.",
      ]
    `);
    expect(
      turn?.rows
        .filter((row) => !turn.foldedRowIds.has(row.id))
        .map((row) => (row.kind === "text" ? row.part.text : row.kind)),
    ).toEqual(["Chattanooga is the pick.", "Here is the page."]);
  });

  it("keeps the words between calls in view while the turn works, and moves them into the run once it folds", () => {
    const words = (isRunning: boolean, ...more: TranscriptMessage[]) => {
      const [turn] = turnsOf(
        [
          typed("Print it"),
          message("assistant", (id) => [
            call(id, "bash", { activity: "Making" }, { exitCode: 0 }),
            said(id, "Here is the sheet."),
            call(id, "bash", { activity: "Printing" }, { exitCode: 0 }),
          ]),
          ...more,
        ],
        { isRunning },
      );
      return turn?.rows
        .filter((row) => row.kind === "text")
        .map((row) => row.part.text);
    };
    const checking = message("assistant", (id) => [
      call(id, "bash", { activity: "Checking" }, { exitCode: 0 }),
    ]);
    const reply = message("assistant", (id) => [said(id, "It printed.")]);
    expect(words(true, checking)).toEqual(["Here is the sheet."]);
    expect(words(false, checking, reply)).toEqual(["It printed."]);
  });

  it("does not open a row per keystroke while an activity's name is written", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "bash",
            { activity: "Checking the page", command: "ls" },
            { exitCode: 0 },
          ),
          call(id, "bash", { activity: "Check" }, undefined, "input-streaming"),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Checking the page x1",
      ]
    `);
  });

  it.each([
    [
      "half of another name",
      { activity: "Conn" },
      ["activity: Setting up Linear x1"],
    ],
    [
      "a name the next field has begun after",
      { activity: "Connecting Linear", explanation: "Show" },
      ["activity: Connecting Linear x2"],
    ],
  ])("names a row for a call still arriving with %s", (_, input, rows) => {
    const [turn] = turnsOf(
      [
        typed("Connect Linear"),
        message("assistant", (id) => [
          call(
            id,
            "bash",
            { activity: "Setting up Linear", command: "ls" },
            { exitCode: 0 },
          ),
          call(id, "connect_app", input, undefined, "input-streaming"),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && shape(turn)).toEqual(rows);
  });

  it("goes on Thinking while a first call's name is half written", () => {
    const [turn] = turnsOf(
      [
        typed("Connect Linear"),
        message("assistant", (id) => [
          call(
            id,
            "connect_app",
            { activity: "Conn" },
            undefined,
            "input-streaming",
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && shape(turn)).toEqual([]);
    expect(turn?.live?.kind).toBe("thinking");
  });

  it.each([
    ["its first call", (one: TranscriptMessage) => [one]],
    [
      "calls over several replies",
      (one: TranscriptMessage) => [
        one,
        message("assistant", (id) => [
          call(id, "bash", { command: "pwd" }, undefined, "input-available"),
        ]),
      ],
    ],
  ])("keeps the working line on Thinking's clock through %s", (_, replies) => {
    const asks = typed("Count the boxes");
    const empty = message("assistant", () => []);
    const [thinking] = turnsOf([asks, empty], { isRunning: true });
    const counting = {
      ...message("assistant", (id) => [
        call(id, "bash", { activity: "Counting boxes", command: "ls" }),
      ]),
      id: empty.id,
      metadata: empty.metadata,
    } as TranscriptMessage;
    const [working] = turnsOf([asks, ...replies(counting)], {
      isRunning: true,
    });
    expect(working?.live?.kind).toBe("activity");
    expect(working?.live).toHaveProperty(
      "since",
      thinking?.live?.kind === "thinking" && thinking.live.since,
    );
  });

  it("starts the working line's clock over after words", () => {
    let wordsEnded: Date | undefined;
    const [turn] = turnsOf(
      [
        typed("Count the boxes"),
        message("assistant", (id) => {
          const words = said(id, "Counting them.");
          wordsEnded = tick();
          return [
            {
              ...words,
              metadata: { ...words.metadata, endedAt: wordsEnded },
            } as SessionMessagePart.Type,
            call(id, "bash", { command: "ls" }, undefined, "input-available"),
          ];
        }),
      ],
      { isRunning: true },
    );
    expect(turn?.live).toMatchObject({ kind: "activity", since: wordsEnded });
  });

  it("ends the activity at a task's card, and starts a new row after it", () => {
    const task = StoreId.newSessionId();
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "bash",
            { activity: "Looking", command: "ls" },
            { exitCode: 0 },
          ),
          call(
            id,
            "bash",
            { activity: "Looking", command: "task new x" },
            { exitCode: 0, handOffs: [{ kind: "created", sessionId: task }] },
          ),
          call(
            id,
            "bash",
            { activity: "Looking", command: "pwd" },
            { exitCode: 0 },
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "activity: Looking x1",
        "task",
        "activity: Looking x1",
      ]
    `);
  });

  it("gives a message to another chat a line of its own, in view once the work folds", () => {
    const [turn] = turnsOf(
      [
        typed("Tell the fares chat"),
        message("assistant", (id) => [
          call(id, "bash", { command: "ls" }, { exitCode: 0 }),
          call(
            id,
            "bash",
            { command: "instrument chats send fares" },
            {
              chatMessagesSent: [
                { chat: "fares", text: "They went up.", title: "Fare watch" },
              ],
              exitCode: 0,
            },
          ),
          call(id, "bash", { command: "pwd" }, { exitCode: 0 }),
          said(id, "Told it."),
        ]),
      ],
      { isRunning: false },
    );
    expect(
      turn?.rows.map((row) => [row.kind, turn.foldedRowIds.has(row.id)]),
    ).toEqual([
      ["activity", true],
      ["chat-message", false],
      ["activity", true],
      ["text", false],
    ]);
  });

  // Sent after the command moved to the background, or before it was stopped.
  it("draws a message on a call's facts under the call, which stays", () => {
    const [turn] = turnsOf(
      [
        typed("Build it, then tell the notes chat"),
        message("assistant", (id) => {
          const [bash, facts] = drove(
            id,
            { command: "make && instrument chats send notes" },
            { changesPage: false },
          );
          if (!bash || facts?.type !== "data-stepFacts") {
            throw new Error("no facts");
          }
          const sent = {
            chat: ChatIdSchema.parse("notes"),
            text: "It built.",
            title: "Release notes",
          };
          return [
            bash,
            { ...facts, data: { ...facts.data, chatMessagesSent: [sent] } },
            said(id, "Told it."),
          ];
        }),
      ],
      { isRunning: false },
    );
    expect(
      turn?.rows.map((row) => [row.kind, turn.foldedRowIds.has(row.id)]),
    ).toEqual([
      ["activity", true],
      ["chat-message", false],
      ["text", false],
    ]);
  });

  it("draws a card for a send that names its message, and none for one that does not", () => {
    const task = StoreId.newSessionId();
    const delivered = StoreId.newMessageId();
    const sendCall = (handOff: Record<string, string>) =>
      message("assistant", (id) => [
        call(
          id,
          "bash",
          { activity: "Asking the task", command: "task send t1" },
          { exitCode: 0, handOffs: [handOff] },
        ),
      ]);
    const sent = sendCall({
      kind: "sent",
      messageId: delivered,
      sessionId: task,
    });
    const [named] = turnsOf([typed("Check last year too"), sent], {
      isRunning: false,
    });
    const [legacy] = turnsOf(
      [
        typed("Check last year too"),
        sendCall({ kind: "sent", sessionId: task }),
      ],
      { isRunning: false },
    );
    expect(
      named?.rows.map((row) =>
        row.kind === "task"
          ? { from: row.from, id: row.id, sessionId: row.sessionId }
          : row.kind,
      ),
    ).toStrictEqual([
      { from: delivered, id: sent.parts[0]?.metadata.id, sessionId: task },
    ]);
    expect(legacy && shape(legacy)).toStrictEqual([
      "activity: Asking the task x1",
    ]);
  });

  it.each([
    [
      "refused",
      {
        inSettings: true,
        message: "belongs to the system",
        state: "refused",
        why: "Can't.",
      },
      ["text: On it.", "activity: Finding x2", "text: I couldn't."],
      0,
      {
        blocked: { inSettings: true, why: "Can't." },
        couldnt: "Couldn’t open Mobile Documents",
        status: "failed",
      },
    ],
    [
      "got wrong",
      { message: "No such app", state: "refused" },
      ["text: On it.", "activity: Finding x2", "text: I couldn't."],
      1,
      { status: "failed" },
    ],
    [
      "asked",
      { kind: "folder", state: "asked", target: "/Users/sam/Notes" },
      ["text: On it.", "activity: Finding x2", "text: I couldn't."],
      1,
      { status: "done" },
    ],
  ] as const)(
    "keeps a permission ask the app %s in its activity, and folds all but a blocked one",
    (_state, output, rows, folded, step) => {
      const turns = turnsOf(
        [
          typed("Transcribe this morning's notes"),
          message("assistant", (id) => [
            said(id, "On it."),
            call(id, "bash", { activity: "Finding", command: "rg x" }),
            call(
              id,
              "ask_permission",
              {
                activity: "Finding",
                kind: "folder",
                reason: "To read them.",
                target: "/Users/sam/Library/Mobile Documents",
              },
              output,
            ),
            said(id, "I couldn't."),
          ]),
        ],
        { isRunning: false },
      );
      const turn = turns.at(-1);
      expect(turn && shape(turn)).toEqual(rows);
      expect(turn?.foldedRowIds.size).toBe(folded);
      const row = turn?.rows.find((each) => each.kind === "activity");
      expect(row?.steps.at(-1)).toMatchObject(step);
      expect(row?.endsBlocked).toBe("blocked" in step ? true : undefined);
    },
  );

  it("opens no activity whose blocked step the work went past", () => {
    const [turn] = turnsOf(
      [
        typed("Transcribe this morning's notes"),
        message("assistant", (id) => [
          call(
            id,
            "ask_permission",
            {
              activity: "Finding",
              kind: "folder",
              reason: "To read them.",
              target: "/Users/sam/Library/Mobile Documents",
            },
            { message: "no", state: "refused", why: "Can't." },
          ),
          call(
            id,
            "bash",
            { activity: "Finding", command: "ls" },
            { exitCode: 0 },
          ),
          said(id, "Found them elsewhere."),
        ]),
      ],
      { isRunning: false },
    );
    expect(
      turn?.rows.flatMap((row) =>
        row.kind === "activity" ? [row.endsBlocked] : [],
      ),
    ).toEqual([undefined]);
  });

  it("keeps words sent whole in view when the work around them folds", () => {
    const labels = "| Shelf | Labels |\n|---|---|\n| A | 12 |";
    let sentId: string | undefined;
    const [turn] = turnsOf(
      [
        typed("Count the labels, then print them."),
        message("assistant", (id) => {
          const send = call(id, "send_to_user", { message: labels });
          const words = {
            ...said(id, labels),
            metadata: { ...meta(id), sentBy: send.metadata.id },
          } as SessionMessagePart.Type;
          sentId = words.metadata.id;
          return [call(id, "bash", { command: "ls" }), send, words];
        }),
        message("assistant", (id) => [
          said(id, "Printing them."),
          call(id, "bash", { command: "lp labels.pdf" }),
        ]),
        message("assistant", (id) => [said(id, "Printed.")]),
      ],
      { isRunning: false },
    );
    const steps = turn?.rows.flatMap((row) =>
      row.kind === "activity" ? row.steps.map(({ tool }) => tool) : [],
    );
    expect(steps).toEqual(["tool-bash", "tool-bash"]);
    expect(turn?.foldedRowIds.size).toBe(3);
    expect(sentId && turn?.foldedRowIds.has(sentId)).toBe(false);
  });

  it("folds the work between what the agent said first and the words it ended on", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          said(id, "On it."),
          call(
            id,
            "bash",
            { activity: "Working", command: "ls" },
            { exitCode: 0 },
          ),
        ]),
        message("assistant", (id) => [
          said(id, "Here it is."),
          said(id, "And more."),
        ]),
      ],
      { isRunning: false },
    );
    expect(turn?.phase).toBe("done");
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "text: On it.",
        "activity: Working x1",
        "text: Here it is.",
        "text: And more.",
      ]
    `);
    const folded = turn?.rows.map((row) => turn.foldedRowIds.has(row.id));
    expect(folded).toEqual([false, true, false, false]);
    expect(turn?.foldLineAt).toBe(turn?.rows[1]?.id);
  });

  it("keeps the words after a first thought above the fold, with its line under them", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          {
            metadata: meta(id),
            state: "done",
            text: "Let me think.",
            type: "reasoning",
          } as SessionMessagePart.Type,
          said(id, "On it."),
          call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
          said(id, "In between."),
          call(id, "bash", { activity: "Checking" }, { exitCode: 0 }),
          said(id, "Here it is."),
        ]),
      ],
      { isRunning: false },
    );
    const folded = turn?.rows.map((row) => turn.foldedRowIds.has(row.id));
    expect(folded).toEqual([false, true, false]);
    expect(turn?.foldLineAt).toBe(turn?.rows[1]?.id);
  });

  it.each([
    ["while it goes on", "streaming", true],
    ["once it has ended", "done", false],
  ] as const)("draws no row for a thought %s", (_when, state, isRunning) => {
    const messages = [
      typed("Do the thing"),
      message("assistant", (id) => [
        {
          metadata: meta(id),
          state,
          text: "Let me think.",
          type: "reasoning",
        } as SessionMessagePart.Type,
        ...(isRunning ? [] : [said(id, "Here it is.")]),
      ]),
    ];
    const [turn] = turnsOf(messages, { isRunning });
    expect(turn?.rows.filter((row) => row.kind === "activity")).toEqual([]);
    expect(turn?.live?.kind).toBe(isRunning ? "thinking" : undefined);
  });

  it("opens the working line onto the thought going on, until something follows it", () => {
    const thinking = (id: StoreId.Message) =>
      ({
        metadata: meta(id),
        state: "streaming",
        text: "Let me think.",
        type: "reasoning",
      }) as SessionMessagePart.Type;
    const first = message("assistant", (id) => [thinking(id)]);
    const live = (messages: Parameters<typeof turnsOf>[0]) =>
      turnsOf(messages, { isRunning: true })[0]?.live;

    expect(live([typed("Do the thing"), first])).toMatchObject({
      kind: "thinking",
      thought: { tool: "reasoning" },
    });
    expect(
      live([
        typed("Do the thing"),
        message("assistant", (id) => [thinking(id), said(id, "Here it is.")]),
      ]),
    ).not.toHaveProperty("thought");
  });

  it.each([
    [
      "**Checking the invoice**\n\nIt is in `Downloads`.",
      "Checking the invoice\n\nIt is in Downloads.",
    ],
    ["**Checking the inv", "Checking the inv"],
  ])("reads the thought %j as a plain line", (text, words) => {
    const thought = message("assistant", (id) => [
      {
        metadata: meta(id),
        state: "streaming",
        text,
        type: "reasoning",
      } as SessionMessagePart.Type,
    ]);
    const [turn] = turnsOf([typed("Do the thing"), thought], {
      isRunning: true,
    });
    expect(turn?.live).toMatchObject({ thought: { explanation: words } });
  });

  it("draws no row for a thought with no words, so Thinking holds until there are some", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          {
            metadata: meta(id),
            state: "streaming",
            text: "",
            type: "reasoning",
          } as SessionMessagePart.Type,
        ]),
      ],
      { isRunning: true },
    );
    expect(turn?.rows).toEqual([]);
    expect(turn?.live?.kind).toBe("thinking");
  });

  it("counts a turn of only words to its end", () => {
    const [turn] = turnsOf(
      [
        typed("Thanks"),
        message("assistant", (id) => [said(id, "Glad it helped.")]),
      ],
      { isRunning: false },
    );
    expect(turn?.endedAt).toBeDefined();
    expect(turn?.workedMs).toBe(
      (turn?.endedAt?.getTime() ?? 0) - (turn?.startedAt.getTime() ?? 0),
    );
    expect(turn?.workedMs).toBeGreaterThan(0);
  });

  it("leaves a message cut across with nothing done but words as it was said", () => {
    const [cut] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "On it.")]),
        typed("Also this"),
      ],
      { isRunning: true },
    );
    expect(cut?.foldedRowIds.size).toBe(0);
    expect(cut?.foldLineAt).toBeUndefined();
  });

  it.each([
    [
      "a turn with no words at the end",
      () =>
        message("assistant", (id) => [
          call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
        ]),
    ],
    [
      "a failed turn",
      () =>
        message(
          "assistant",
          (id) => [
            call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
            said(id, "Partly."),
          ],
          { error: { kind: "provider", message: "Nope" } },
        ),
    ],
  ])("leaves %s open", (_name, reply) => {
    const [turn] = turnsOf([typed("Do the thing"), reply()], {
      isRunning: false,
    });
    expect(turn?.foldedRowIds.size).toBe(0);
    expect(turn && isTurnFolded(turn, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("keeps a turn that started a task open, and never folds while it works", () => {
    const task = StoreId.newSessionId();
    const messages = [
      typed("Do the thing"),
      message("assistant", (id) => [
        call(
          id,
          "bash",
          { activity: "Looking", command: "ls" },
          { exitCode: 0 },
        ),
        call(
          id,
          "bash",
          { command: "task new" },
          { exitCode: 0, handOffs: [{ kind: "created", sessionId: task }] },
        ),
        said(id, "It's on its way."),
      ]),
    ];
    const [done] = turnsOf(messages, { isRunning: false });
    expect(done?.foldedRowIds.size).toBe(0);
    const [working] = turnsOf(messages, { isRunning: true });
    expect(working?.foldedRowIds.size).toBe(0);
    expect(working?.phase).toBe("working");
  });

  it("puts no Thinking under a task's card, while the step after it draws what it shows", () => {
    const task = StoreId.newSessionId();
    const started = message("assistant", (id) => [
      call(
        id,
        "bash",
        { command: "task new" },
        { exitCode: 0, handOffs: [{ kind: "created", sessionId: task }] },
      ),
    ]);
    const live = (...after: Parameters<typeof turnsOf>[0]) =>
      turnsOf([typed("Do the thing"), started, ...after], {
        isRunning: true,
      })[0]?.live;
    expect(live()).toBeUndefined();
    expect(
      live(
        message("assistant", (id) => [
          {
            metadata: meta(id),
            state: "streaming",
            text: "Let me think.",
            type: "reasoning",
          } as SessionMessagePart.Type,
        ]),
      ),
    ).toBeUndefined();
    expect(
      live(
        message("assistant", (id) => [
          said(id, "It's on its way.", "streaming"),
        ]),
      )?.kind,
    ).toBe("writing");
  });

  it("keeps the card asking how it went out of the rows", () => {
    const card = (data: { outcome?: "dismissed" | "sent" }) =>
      turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            said(id, "Done."),
            { data, metadata: meta(id), type: "data-ratingCard" },
          ]),
        ],
        { isRunning: false },
      )[0];
    const waiting = card({});
    expect(waiting?.ratingCard?.data).toEqual({});
    expect(waiting?.rows.map((row) => row.kind)).toEqual(["text"]);
    expect(card({ outcome: "sent" })?.ratingCard?.data.outcome).toBe("sent");
    expect(card({ outcome: "dismissed" })?.ratingCard).toBeUndefined();
  });

  it("puts an offer the person asked for at the end of the reply, whatever became of it", () => {
    const turns = (output: object) =>
      turnsOf(
        [
          typed("Which link is wrong? Then offer to send your answer."),
          message("assistant", (id) => [
            call(id, "bash", { activity: "Looking" }, { exitCode: 0 }),
            call(id, "offer_feedback", {}, { offered: true, ...output }),
            said(id, "The first one."),
          ]),
          message("user", (id) => [
            {
              data: { events: [] },
              metadata: meta(id),
              type: "data-taskEvent",
            } as SessionMessagePart.Type,
          ]),
          message("assistant", (id) => [said(id, "The task is done too.")]),
        ],
        { isRunning: false },
      );
    const endsWith = (output: object) => {
      const [end] = repliesOf(turns(output)).ends.values();
      return end?.askedOffers?.at(-1)?.output;
    };
    expect(endsWith({ suggestion: { name: "Clio" } })).toMatchObject({
      suggestion: { name: "Clio" },
    });
    const [turn] = turns({ asked: true });
    expect(turn?.rows.map((row) => row.kind)).toEqual(["activity", "text"]);
    expect(turn?.foldedRowIds.size).toBe(1);
    expect(endsWith({ asked: true })).toMatchObject({ asked: true });
    expect(endsWith({ asked: true, outcome: "sent" })).toMatchObject({
      outcome: "sent",
    });
    const [own] = turns({});
    expect(own?.rows.map((row) => row.kind)).toEqual([
      "activity",
      "ask",
      "text",
    ]);
    expect(endsWith({})).toBeUndefined();
  });

  it("puts every offer the person asked for in one reply at its end, in call order", () => {
    const turns = turnsOf(
      [
        typed("Send these as two separate reports."),
        message("assistant", (id) => [
          call(
            id,
            "offer_feedback",
            { summary: "first" },
            { asked: true, offered: true },
          ),
          call(
            id,
            "offer_feedback",
            { summary: "second" },
            { asked: true, offered: true },
          ),
          said(id, "Both are ready to send."),
        ]),
      ],
      { isRunning: false },
    );
    const [end] = repliesOf(turns).ends.values();
    expect(end?.askedOffers?.map((part) => part.input)).toEqual([
      { summary: "first" },
      { summary: "second" },
    ]);
  });

  it("keeps a branch's note on its last copied turn, out of the rows", () => {
    const data = {
      chat: "2026-11-08-pricing-7k3q",
      records: "/records",
      title: "Pricing",
      work: "/work",
    };
    const turns = turnsOf(
      [
        typed("Compare the prices"),
        message("assistant", (id) => [said(id, "Done.")]),
        message("user", (id) => [
          { data, metadata: meta(id), type: "data-branchedFrom" },
        ]),
      ],
      { isRunning: false },
    );
    expect(turns).toHaveLength(1);
    expect(turns[0]?.branchedFrom?.data).toEqual(data);
    expect(turns[0]?.rows.map((row) => row.kind)).toEqual(["text"]);
  });

  it("waits for the summary or the wait, whichever comes first", () => {
    const messages = [
      typed("Do the thing"),
      message("assistant", (id) => [
        call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
        said(id, "Done."),
      ]),
    ];
    const [turn] = turnsOf(messages, { isRunning: false });
    if (!turn?.endedAt) {
      throw new Error("A finished turn has an end");
    }
    const end = turn.endedAt.getTime();
    expect(isTurnFolded(turn, end + FOLD_WAIT_MS - 1)).toBe(false);
    expect(isTurnFolded(turn, end + FOLD_WAIT_MS)).toBe(true);
    expect(isTurnFolded({ ...turn, summary: "Did it" }, end)).toBe(true);
  });

  it("shows the rows of a turn still to fold as they stood while it worked", () => {
    const messages = [
      typed("Which plants need water?"),
      message("assistant", (id) => [
        call(id, "bash", {}, { exitCode: 0 }),
        said(id, "I found the list."),
        call(id, "bash", {}, { exitCode: 0 }),
      ]),
      message("assistant", (id) => [said(id, "The ferns.")]),
    ];
    const [working] = turnsOf(messages, { isRunning: true });
    const [ended] = turnsOf(messages, { isRunning: false });
    if (!working || !ended) {
      throw new Error("One turn each");
    }
    const idsOf = (turn: Turn) => turn.rows.map((row) => row.id);
    expect(idsOf(turnAsShown(ended, false))).toEqual(idsOf(working));
    expect(turnAsShown(ended, false).foldedRowIds.size).toBe(3);
    // Folded, the words are in the run they were said in.
    expect(turnAsShown(ended, true).rows.map((row) => row.kind)).toEqual([
      "activity",
      "text",
    ]);
  });

  it("never folds a turn a message cut across", () => {
    const [cut] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Finished" }, { exitCode: 0 }),
          call(
            id,
            "bash",
            { activity: "Still going", command: "sleep" },
            undefined,
            "input-available",
          ),
        ]),
        message("user", (id) => [
          said(id, "Also this"),
          {
            data: { text: MID_TURN_NOTE },
            metadata: meta(id),
            type: "data-intent",
          } as SessionMessagePart.Type,
        ]),
      ],
      { isRunning: true },
    );
    if (!cut) {
      throw new Error("Expected the first turn");
    }
    expect(cut.phase).toBe("done");
    expect(cut.foldedRowIds.size).toBe(0);
    expect(isTurnFolded(cut, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  describe("a switch of model", () => {
    const switched = (id: StoreId.Message, from = "a") =>
      ({
        data: { from: { modelId: from }, to: { modelId: "b" } },
        metadata: meta(id),
        type: "data-modelChange",
      }) as SessionMessagePart.Type;
    const rowsOf = (messages: TranscriptMessage[]) =>
      turnsOf(messages, { isRunning: false, sessionId }).flatMap(({ rows }) =>
        rows.map((row) => (row.kind === "note" ? row.part.type : row.kind)),
      );
    const failed = (from?: string) =>
      message("assistant", (id) => [switched(id, from)], {
        error: { kind: "unknown", message: "No" },
      });
    const answer = () => message("assistant", (id) => [said(id, "Done.")]);

    it("goes under the failed reply that was asked again", () => {
      const rows = rowsOf([typed("Go"), failed(), answer()]);
      expect(rows.slice(-2)).toEqual(["data-modelChange", "text"]);
    });

    it("goes above the reply of a turn the app started", () => {
      const wake = message("user", (id) => [switched(id)]);
      const rows = rowsOf([typed("Go"), answer(), wake, answer()]);
      expect(rows).toContain("data-modelChange");
    });

    it("is left to the line over a message the person sent", () => {
      const sent = message("user", (id) => [said(id, "Go"), switched(id)]);
      expect(rowsOf([sent, answer()])).toEqual(["text"]);
    });

    it("leaves out one recorded as from the app's own message", () => {
      expect(
        rowsOf([typed("Go"), failed(SYNTHETIC_MODEL_ID), answer()]),
      ).not.toContain("data-modelChange");
    });
  });

  it("says a repeated line once", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "Trying.")]),
        message("assistant", (id) => [said(id, "Trying.")]),
        message("assistant", (id) => [said(id, "Trying. And done.")]),
      ],
      { isRunning: false },
    );
    expect(turn && shape(turn)).toMatchInlineSnapshot(`
      [
        "text: Trying.",
        "text: And done.",
      ]
    `);
  });

  it("draws no row for a line while it is still the one before it", () => {
    const last = (words: string) => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [said(id, "Trying.")]),
          message("assistant", (id) => [said(id, words, "streaming")]),
        ],
        { isRunning: true },
      );
      return turn && shape(turn);
    };
    expect(last("Try")).toEqual(["text: Trying."]);
    expect(last("Trying.")).toEqual(["text: Trying."]);
    expect(last("Trying. And")).toEqual(["text: Trying.", "text: And"]);
    expect(last("Trial")).toEqual(["text: Trying.", "text: Trial"]);
  });

  it("keeps the turn of a slice whose messages have not changed", () => {
    const first = [
      typed("One"),
      message("assistant", (id) => [said(id, "Done.")]),
    ];
    const cache: TurnsCache = new Map();
    const before = turnsOf(first, { isRunning: false }, cache);
    const second = typed("Two");
    const after = turnsOf([...first, second], { isRunning: true }, cache);
    expect(after[0]).toBe(before[0]);
    expect(after).toHaveLength(2);
    const again = turnsOf([...first, second], { isRunning: true }, cache);
    expect(again[1]).toBe(after[1]);
  });
});

describe("the work card", () => {
  const cardKinds = (turn: Turn | undefined) =>
    (turn?.rows ?? []).flatMap((row) =>
      row.kind === "activity"
        ? cardsOf(row).map(
            (card) => `${card.kind} x${card.steps.length.toString()}`,
          )
        : [],
    );

  it("gives a run of one kind one card, a file a card of its own, and an edit, a search or a page read none", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "write_file", {
            activity: "Writing",
            content: "a",
            filePath: "/a.md",
          }),
          call(id, "write_file", {
            activity: "Writing",
            content: "b",
            filePath: "/b.md",
          }),
          call(
            id,
            "bash",
            { activity: "Checking", command: "ls" },
            { exitCode: 0 },
          ),
          call(id, "edit_file", {
            activity: "Fixing",
            filePath: "/a.md",
            newString: "y",
            oldString: "x",
          }),
          call(
            id,
            "web_search",
            { activity: "Looking", query: "cats" },
            {
              results: {
                kind: "excerpts",
                sources: [{ title: "Cats", url: "https://cats.example" }],
              },
              state: "success",
            },
          ),
          call(
            id,
            "web_fetch",
            { activity: "Looking", url: "https://cats.example" },
            { state: "success", text: "# Cats\n\nThey purr." },
          ),
          ...drove(
            id,
            { activity: "Browsing", command: "agent-browser click @e1" },
            { changesPage: true },
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(cardKinds(turn)).toMatchInlineSnapshot(`
      [
        "files x1",
        "files x1",
        "page x1",
      ]
    `);
    expect(turn && workCardOf(turn)?.kind).toBe("page");
  });

  it("puts up a page card for a command that changes the page, which reads join", () => {
    const browsing = (changes: boolean[]) =>
      turnsOf(
        [
          typed("look"),
          message("assistant", (id) =>
            changes.flatMap((changesPage) =>
              drove(
                id,
                { activity: "Browsing", command: "agent-browser x" },
                { changesPage },
              ),
            ),
          ),
        ],
        { isRunning: true },
      )[0];
    expect(cardKinds(browsing([false, false]))).toEqual([]);
    expect(cardKinds(browsing([false, true, false]))).toEqual(["page x2"]);
  });

  it("keeps the words of a reply that was stopped", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "Halfway through")], {
          error: { kind: "aborted" },
        }),
      ],
      { isRunning: false },
    );
    expect(turn?.rows.map((row) => row.kind)).toEqual(["text"]);
  });

  it("keeps the same words after a wake", () => {
    const wake = message("user", (id) => [
      {
        data: { events: [] },
        metadata: meta(id),
        type: "data-taskEvent",
      } as SessionMessagePart.Type,
    ]);
    const turns = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "Done.")]),
        wake,
        message("assistant", (id) => [said(id, "Done.")]),
      ],
      { isRunning: false },
    );
    expect(
      turns.flatMap((turn) => turn.rows.filter((row) => row.kind === "text")),
    ).toHaveLength(2);
  });

  // Tasks started together end one by one, and only the last wakes the chat.
  it("opens no turn for a task's finish while its box works on, and one for the wake that answers", () => {
    const event = (more: Record<string, unknown>) =>
      message("user", (id) => [
        {
          data: {
            events: [
              { sessionId: StoreId.newSessionId(), status: "done", title: "T" },
            ],
            ...more,
          },
          metadata: meta(id),
          type: "data-taskEvent",
        } as SessionMessagePart.Type,
      ]);
    const started = [
      typed("Compare these"),
      message("assistant", (id) => [said(id, "Started both.")]),
    ];
    const quiet = event({ quiet: true, stillWorking: ["t2"] });
    const before = turnsOf(started, { isRunning: false });

    expect(turnsOf([...started, quiet], { isRunning: false })).toEqual(before);
    expect(
      turnsOf(
        [
          ...started,
          quiet,
          event({ earlier: ["t1"] }),
          message("assistant", (id) => [said(id, "Front is cheaper.")]),
        ],
        { isRunning: false },
      ).map(shape),
    ).toEqual([["text: Started both."], ["text: Front is cheaper."]]);
  });

  it("carries a wake after the answer on in a turn of its own, and keeps one while the agent works", () => {
    const wake = () =>
      message("user", (id) => [
        {
          data: { events: [] },
          metadata: meta(id),
          type: "data-taskEvent",
        } as SessionMessagePart.Type,
      ]);
    const answered = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
          said(id, "I've started on it."),
        ]),
        wake(),
        message("assistant", (id) => [said(id, "It's done.")]),
      ],
      { isRunning: false },
    );
    expect(
      answered.map((turn) => ({
        opener: turn.opener !== undefined,
        rows: turn.rows.map((row) => row.kind),
      })),
    ).toEqual([
      { opener: true, rows: ["activity", "text"] },
      { opener: false, rows: ["text"] },
    ]);
    expect(answered[0]?.foldedRowIds.size).toBe(1);
    const replies = repliesOf(answered);
    expect([...replies.carriedOn]).toEqual([answered[1]?.id]);
    expect([...replies.ends.keys()]).toEqual([answered[1]?.id]);
    expect(
      replies.ends.get(answered[1]!.id)?.replies.map((reply) => reply.id),
    ).toEqual(
      answered.flatMap((turn) => turn.replies.map((reply) => reply.id)),
    );
    expect(repliesOf(answered).ends.get(answered[1]!.id)).toBe(
      replies.ends.get(answered[1]!.id),
    );
    const finished = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "I've started on it.")]),
        message("user", (id) => [
          {
            data: {
              events: [
                {
                  sessionId: StoreId.newSessionId(),
                  status: "done",
                  summary: "Done.",
                  title: "The thing",
                },
              ],
            },
            metadata: meta(id),
            type: "data-taskEvent",
          } as SessionMessagePart.Type,
        ]),
        message("assistant", (id) => [said(id, "It's done.")]),
      ],
      { isRunning: false },
    );
    expect(finished.map((turn) => turn.opener !== undefined)).toEqual([
      true,
      false,
    ]);
    expect(
      [...repliesOf(finished).ends.values()].map((end) => end.hasFooter),
    ).toEqual([true]);
    // While the wake's work goes on, neither turn has a footer yet.
    const goingOn = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [said(id, "I've started on it.")]),
        wake(),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Working" }),
        ]),
      ],
      { isRunning: true },
    );
    expect(goingOn).toHaveLength(2);
    expect(repliesOf(goingOn).ends.size).toBe(0);
    const working = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
        ]),
        wake(),
        message("assistant", (id) => [said(id, "It's done.")]),
      ],
      { isRunning: false },
    );
    expect(working).toHaveLength(1);
  });

  it("gives a scheduled run a reply of its own, and keeps a nudge in the run it nudges", () => {
    const run = (nudge?: number) =>
      message("user", (id) => [
        {
          data: {
            by: "schedule",
            name: "Morning news",
            timeZone: "America/Chicago",
            ...(nudge === undefined ? {} : { nudge }),
          },
          metadata: meta(id),
          type: "data-scheduledRun",
        } as SessionMessagePart.Type,
      ]);
    const turns = turnsOf(
      [
        typed("Get me the news every morning"),
        message("assistant", (id) => [said(id, "Scheduled.")]),
        run(),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Reading" }),
        ]),
        run(1),
        message("assistant", (id) => [said(id, "Here's the news.")]),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Saving" }, { exitCode: 0 }),
        ]),
        run(),
        message("assistant", (id) => [said(id, "Today's news.")]),
      ],
      { isRunning: false },
    );
    expect(turns.map((turn) => turn.replies.length)).toEqual([1, 3, 1]);
    const { carriedOn, ends } = repliesOf(turns);
    expect(carriedOn.size).toBe(0);
    expect([...ends.keys()]).toEqual(turns.map((turn) => turn.id));
  });

  it.each([
    {
      first: "aborted",
      lines: [undefined, { computer: "Studio Mac", kind: "stoppedOn" }],
      standing: "stopped",
    },
    {
      // Heard to stop only after the second began.
      first: "aborted",
      lines: [undefined, { computer: "Studio Mac", kind: "stoppedOn" }],
      standing: "working",
    },
    {
      first: "stop",
      lines: [
        { computer: "Studio Mac", kind: "ranOn" },
        { computer: "MacBook", kind: "ranOn" },
      ],
      standing: "finished",
    },
    {
      // Nothing of the first's has arrived, so its name would head nothing.
      first: "none",
      lines: [undefined],
      standing: "working",
    },
  ])(
    "names the computers of a message moved while the first was $standing and ended on $first",
    ({ first, lines, standing }) => {
      const notes = message("user", (id) => [
        {
          data: { computer: "Studio Mac", standing },
          metadata: meta(id),
          type: "data-movedFrom",
        } as SessionMessagePart.Type,
      ]);
      const turns = turnsOf(
        [
          typed("Make the PDF"),
          ...(first === "none"
            ? []
            : [
                message("assistant", (id) => [said(id, "On it.")], {
                  finishReason: first,
                }),
              ]),
          {
            ...notes,
            role: "user",
            writtenOn: { device: "b", here: false, name: "MacBook" },
          },
          message("assistant", (id) => [said(id, "Done.")]),
        ],
        { isRunning: false },
      );
      expect(turns.map((turn) => turn.computerLine)).toEqual(lines);
      // Each computer's reply has its own footer.
      expect(repliesOf(turns).ends.size).toBe(first === "none" ? 1 : 2);
    },
  );

  it("gives each task a call started its own row", () => {
    const [one, two] = [StoreId.newSessionId(), StoreId.newSessionId()];
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "bash",
            { command: "task new" },
            {
              exitCode: 0,
              handOffs: [
                { kind: "created", sessionId: one },
                { kind: "created", sessionId: two },
              ],
            },
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(new Set(turn?.rows.map((row) => row.id)).size).toBe(2);
  });

  it("tells an old error it is no longer the last message", () => {
    const cache: TurnsCache = new Map();
    const failed = [
      typed("Do the thing"),
      message("assistant", () => [], { error: { kind: "provider" } }),
    ];
    const lastness = (turn: Turn | undefined) =>
      turn?.rows.find((row) => row.kind === "error")?.isLastMessage;
    expect(lastness(turnsOf(failed, { isRunning: false }, cache)[0])).toBe(
      true,
    );
    expect(
      lastness(
        turnsOf([...failed, typed("Again")], { isRunning: true }, cache)[0],
      ),
    ).toBe(false);
  });

  it("tells an error a wake carried the chat past what a fold with no cache does", () => {
    const cache: TurnsCache = new Map();
    const failed = [
      typed("Do the thing"),
      message("assistant", (id) => [said(id, "I've started on it.")], {
        error: { kind: "provider" },
      }),
    ];
    const lastness = (turn: Turn | undefined) =>
      turn?.rows.find((row) => row.kind === "error")?.isLastMessage;
    expect(lastness(turnsOf(failed, { isRunning: false }, cache)[0])).toBe(
      true,
    );
    const woken = [
      ...failed,
      message("user", (id) => [
        {
          data: { events: [] },
          metadata: meta(id),
          type: "data-taskEvent",
        } as SessionMessagePart.Type,
      ]),
    ];
    const kept = turnsOf(woken, { isRunning: true }, cache);
    expect(kept).toHaveLength(2);
    expect(lastness(kept[0])).toBe(false);
    expect(kept).toEqual(turnsOf(woken, { isRunning: true }));
  });

  it.each([
    [
      "a question not answered",
      "choose",
      { questions: [] },
      undefined,
      "input-available",
    ],
    [
      "a question up on its card, not answered",
      "choose",
      { questions: [] },
      { asked: true },
      "output-available",
    ],
    [
      "a sign-in nothing has settled",
      "connect_app",
      { apps: ["notion"] },
      asked("notion"),
      "output-available",
    ],
  ] as const)(
    "keeps the whole turn open for %s",
    (_name, tool, input, output, state) => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            call(id, "bash", { activity: "Working" }, { exitCode: 0 }),
            call(id, tool, input, output, state),
            said(id, "Waiting on you."),
          ]),
        ],
        { isRunning: false },
      );
      expect(turn?.rows.find((row) => row.kind === "ask")).toMatchObject({
        isOpen: true,
      });
      expect(turn?.foldedRowIds.size).toBe(0);
    },
  );

  it("puts what the turn did above the card it ended on", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          said(id, "Saved. A few questions."),
          call(id, "choose", { questions: [] }, {}),
          {
            data: {
              changes: [{ change: "changed", kind: "project", name: "Garden" }],
            },
            metadata: meta(id),
            type: "data-setupChanges",
          } as SessionMessagePart.Type,
        ]),
      ],
      { isRunning: false },
    );
    expect(turn?.rows.map((row) => row.kind)).toEqual(["text", "note", "ask"]);
  });

  it.each([
    ["a task started before any step", "task"],
    ["a note before any step", "note"],
  ] as const)("keeps the whole turn open for %s", (_name, first) => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          first === "task"
            ? call(
                id,
                "bash",
                { command: "task new" },
                {
                  exitCode: 0,
                  handOffs: [
                    { kind: "created", sessionId: StoreId.newSessionId() },
                  ],
                },
              )
            : ({
                data: {
                  changes: [
                    { change: "added", kind: "memory", name: "no-stevia" },
                  ],
                },
                metadata: meta(id),
                type: "data-setupChanges",
              } as SessionMessagePart.Type),
          call(id, "bash", { activity: "Looking" }, { exitCode: 0 }),
          said(id, "Done."),
        ]),
      ],
      { isRunning: false },
    );
    expect(turn?.foldedRowIds.size).toBe(0);
  });

  it.each([
    ["under the reply", "after", 1],
    ["between the last step and the reply", "before", 1],
  ] as const)(
    "with a note %s, %s the reply, folds %i row(s)",
    (_name, where, folded) => {
      const note = (id: StoreId.Message) =>
        ({
          data: {
            changes: [{ change: "added", kind: "memory", name: "no-stevia" }],
          },
          metadata: meta(id),
          type: "data-setupChanges",
        }) as SessionMessagePart.Type;
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            call(id, "bash", { activity: "Looking" }, { exitCode: 0 }),
            ...(where === "before" ? [note(id)] : []),
            said(id, "Done."),
            ...(where === "after" ? [note(id)] : []),
          ]),
        ],
        { isRunning: false },
      );
      expect(turn?.rows.some((row) => row.kind === "note")).toBe(true);
      expect(turn?.foldedRowIds.size).toBe(folded);
    },
  );

  it.each([
    ["a permission given between two steps", ["Looking", "allowed", "Writing"]],
    ["a permission given just before the reply", ["Looking", "allowed"]],
    [
      "a page taken over and given back",
      ["Looking", "taken", "returned", "Writing"],
    ],
    ["a capacity wait the turn went past", ["Looking", "waited", "Writing"]],
  ] as const)("folds all of its work around %s", (_name, work) => {
    const wake = (part: Record<string, unknown>) =>
      message("user", (id) => [
        { ...part, metadata: meta(id) } as SessionMessagePart.Type,
      ]);
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        ...work.map((item) => {
          switch (item) {
            case "allowed": {
              return wake({
                data: { answer: "allowed", kind: "app", target: "notion" },
                type: "data-permissionAnswer",
              });
            }
            case "returned":
            case "taken": {
              return wake({
                data: {
                  page: { title: "Shop", url: "https://shop.example" },
                  stage: item,
                  tab: "tab-1",
                },
                type: "data-pageTakeover",
              });
            }
            case "waited": {
              return message("assistant", () => [], {
                error: {
                  kind: "api-call",
                  message: "No",
                  name: "x",
                  responseBody: JSON.stringify({
                    error: { code: "concurrency-limit" },
                  }),
                  url: "u",
                },
              });
            }
            default: {
              return message("assistant", (id) => [
                call(id, "bash", { activity: item }, { exitCode: 0 }),
              ]);
            }
          }
        }),
        message("assistant", (id) => [said(id, "Done.")]),
      ],
      { isRunning: false },
    );
    const kinds = turn?.rows.map((row) => row.kind);
    expect(kinds).toEqual([
      ...work.map((item) =>
        item === "waited"
          ? "error"
          : item === "allowed" || item === "taken" || item === "returned"
            ? "note"
            : "activity",
      ),
      "text",
    ]);
    expect(turn?.foldedRowIds).toEqual(
      new Set(turn?.rows.slice(0, -1).map((row) => row.id)),
    );
  });

  it("folds a turn whose question the person wrote past without answering", () => {
    const cache: TurnsCache = new Map();
    const question = [
      typed("Plan the trip"),
      message("assistant", (id) => [
        call(id, "bash", { activity: "Looking" }, { exitCode: 0 }),
        call(
          id,
          "choose",
          { questions: [] },
          { asked: true },
          "output-available",
        ),
        said(id, "Two questions for you above."),
      ]),
    ];
    expect(
      turnsOf(question, { isRunning: false }, cache)[0]?.foldedRowIds.size,
    ).toBe(0);
    expect(
      turnsOf(
        [...question, typed("Actually, never mind")],
        { isRunning: false },
        cache,
      )[0]?.foldedRowIds.size,
    ).toBe(2);
  });

  it("keeps a feedback offer in view until the person answers it or writes past it, then folds the turn", () => {
    const folded = (
      output: unknown,
      ...after: ReturnType<typeof typed>[]
    ): number | undefined =>
      turnsOf(
        [
          typed("Is the link wrong?"),
          message("assistant", (id) => [
            call(id, "offer_feedback", {}, output),
            said(id, "Yes, it is."),
          ]),
          ...after,
        ],
        { isRunning: false },
      )[0]?.foldedRowIds.size;
    expect(folded({ offered: true })).toBe(0);
    expect(folded({ offered: true, outcome: "sent" })).toBe(1);
    expect(folded({ offered: true }, typed("Thanks"))).toBe(1);
  });

  it("keeps a question open through a task's wake until its answer is on the call, then folds the turn", () => {
    const turn = (output: unknown) =>
      turnsOf(
        [
          typed("Plan the trip"),
          message("assistant", (id) => [
            call(id, "bash", { activity: "Looking" }, { exitCode: 0 }),
            call(id, "choose", { questions: [] }, output, "output-available"),
          ]),
          message("user", (id) => [
            {
              data: { events: [] },
              metadata: meta(id),
              type: "data-taskEvent",
            } as SessionMessagePart.Type,
          ]),
          message("assistant", (id) => [said(id, "The flights are in.")]),
        ],
        { isRunning: false },
      )[0];
    expect(turn({ asked: true })?.foldedRowIds.size).toBe(0);
    expect(
      turn({
        answer: { replies: [{ picked: ["Friday"] }] },
        asked: true,
      })?.foldedRowIds.size,
    ).toBe(2);
  });

  it.each([
    ["connecting", ["notion"], [["connected", "notion"]], true],
    ["being declined", ["notion"], [["declined", "notion"]], true],
    ["the app going", ["notion"], [["removed", "notion"]], true],
    ["a failure, to try again", ["notion"], [["failed", "notion"]], false],
    [
      "a retry that worked",
      ["notion"],
      [
        ["failed", "notion"],
        ["connected", "notion"],
      ],
      true,
    ],
    ["another app's news", ["notion"], [["connected", "linear"]], false],
    ["one app of two", ["notion", "linear"], [["connected", "notion"]], false],
    [
      "both apps of two",
      ["notion", "linear"],
      [
        ["connected", "notion"],
        ["declined", "linear"],
      ],
      true,
    ],
  ])("folds a sign-in or not after %s", (_name, apps, events, folds) => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "connect_app",
            { apps },
            { apps: apps.map((app) => asked(app)) },
          ),
        ]),
        ...events.map(([event, slug]) =>
          message("user", (id) => [
            {
              data: {
                apps: [],
                events: [{ event, name: slug, slug }],
              },
              metadata: meta(id),
              type: "data-appEvent",
            } as unknown as SessionMessagePart.Type,
          ]),
        ),
        message("assistant", (id) => [said(id, "Here's where that got to.")]),
      ],
      { isRunning: false },
    );
    const ask = turn?.rows.find((row) => row.kind === "ask");
    expect(ask && turn?.foldedRowIds.has(ask.id)).toBe(folds);
  });

  it.each([
    ["news of the app itself", undefined, false],
    ["an answer for another address", ["https://files.example.com"], false],
    ["an answer for its own", ["https://uploads.example.com"], true],
  ])(
    "folds a card asking for a key to go to an address after %s",
    (_name, hosts, folds) => {
      const row = {
        ...asked("notes"),
        hosts: ["https://uploads.example.com"],
        kind: "key",
      };
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            call(id, "connect_app", { slugs: [] }, { apps: [row] }),
          ]),
          message("user", (id) => [
            {
              data: {
                apps: [],
                events: [
                  { event: "connected", hosts, name: "notes", slug: "notes" },
                ],
              },
              metadata: meta(id),
              type: "data-appEvent",
            } as unknown as SessionMessagePart.Type,
          ]),
          message("assistant", (id) => [said(id, "On it.")]),
        ],
        { isRunning: false },
      );
      const ask = turn?.rows.find((each) => each.kind === "ask");
      expect(ask && turn?.foldedRowIds.has(ask.id)).toBe(folds);
    },
  );

  it("shows nothing for a call that failed", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "write_file",
            { content: "", filePath: "notes.md" },
            undefined,
            "output-error",
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && workCardOf(turn)).toBeUndefined();
  });

  it.each([true, false])(
    "says whether a written file is new (%s), once the call has said",
    (isNewFile) => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            call(
              id,
              "write_file",
              { content: "a", filePath: "/a.md" },
              { filePath: "/a.md", isNewFile },
            ),
          ]),
        ],
        { isRunning: true },
      );
      const shows = turn && workCardOf(turn)?.steps.at(-1)?.shows;
      expect(shows?.kind === "file" && shows.isNew).toBe(isNewFile);
    },
  );

  it.each([
    ["a short file whole", "# Title\nfirst", "# Title\nfirst"],
    [
      "the end of a long one from its first whole line",
      `${"x".repeat(2000)}\nlast line`,
      "last line",
    ],
    [
      "the end of a long one from its first whole paragraph",
      `${"x".repeat(2000)}\nend of a paragraph\n\nnext one`,
      "next one",
    ],
    [
      "the end of a long one inside a fence with the fence's opening",
      `\`\`\`ts\n${"x\n\n".repeat(700)}last\n`,
      `\`\`\`ts\n\n${"x\n\n".repeat(498)}last\n`,
    ],
  ])("shows %s as it is written", (_, content, words) => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(
            id,
            "write_file",
            { content, filePath: "/a.md" },
            undefined,
            "input-streaming",
          ),
        ]),
      ],
      { isRunning: true },
    );
    const shows = turn && workCardOf(turn)?.steps.at(-1)?.shows;
    expect(shows?.kind === "file" && shows.words).toBe(words);
  });

  it.each([
    [
      "code as it is written",
      "/scrape.py",
      "import os\nprint(1)",
      "input-streaming",
      2,
    ],
    ["code ending its line", "/scrape.py", "import os\n", "input-streaming", 1],
    ["data", "/rows.json", "{", "input-streaming", 1],
    [
      "no code once written",
      "/scrape.py",
      "a\nb",
      "output-available",
      undefined,
    ],
    [
      "no prose, which its card shows",
      "/a.md",
      "# A\nb",
      "input-streaming",
      undefined,
    ],
    [
      "no page, which its card shows",
      "/a.html",
      "<h1>\n",
      "input-streaming",
      undefined,
    ],
  ] as const)(
    "counts the lines of %s",
    (_, filePath, content, state, lines) => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            call(id, "write_file", { content, filePath }, {}, state),
          ]),
        ],
        { isRunning: true },
      );
      const shows = turn?.rows
        .flatMap((row) => (row.kind === "activity" ? row.steps : []))
        .at(-1)?.shows;
      expect(shows?.kind === "file" ? shows.lines : "no file").toBe(lines);
    },
  );

  it("ends the card at what the agent says after the work, working or ended, and puts one up again at the next call", () => {
    const searched = (id: Parameters<typeof call>[0]) =>
      call(
        id,
        "write_file",
        { activity: "Writing", content: "a", filePath: "/a.md" },
        {},
      );
    const spoke = [
      typed("Do the thing"),
      message("assistant", (id) => [searched(id), said(id, "Found it.")]),
    ];
    const [searching] = turnsOf(
      [typed("Do the thing"), message("assistant", (id) => [searched(id)])],
      { isRunning: true },
    );
    expect(searching && workCardOf(searching)?.kind).toBe("files");
    const [speaking] = turnsOf(spoke, { isRunning: true });
    expect(speaking && workCardOf(speaking)).toBeUndefined();
    const [ended] = turnsOf(spoke, { isRunning: false });
    expect(ended && workCardOf(ended)).toBeUndefined();
    const [movedOn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          searched(id),
          said(id, "Found it."),
          call(
            id,
            "generate_image",
            { activity: "Drawing" },
            undefined,
            "input-available",
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(movedOn && workCardOf(movedOn)?.kind).toBe("generated");
  });

  it("draws a task's card from its call as it arrives, under the call's id once the task exists", () => {
    const task = StoreId.newSessionId();
    const step = StoreId.newPartId();
    const startedBy = (
      output: Record<string, unknown> | undefined,
      state?: SessionMessagePart.ToolPart["state"],
    ) =>
      message("assistant", (id) => {
        const bash = call(
          id,
          "bash",
          {
            activity: "Starting a task",
            command: "instrument task new --name 'Price check' <<'EOF'",
          },
          output,
          state,
        );
        return [
          { ...bash, metadata: { ...bash.metadata, id: step } },
        ] as SessionMessagePart.Type[];
      });
    const rowsAt = (
      output: Record<string, unknown> | undefined,
      state?: SessionMessagePart.ToolPart["state"],
    ) =>
      turnsOf([typed("Check prices"), startedBy(output, state)], {
        isRunning: true,
      })[0]?.rows.map((row) =>
        row.kind === "task"
          ? {
              activity: row.activity,
              id: row.id,
              name: row.name,
              sessionId: row.sessionId,
            }
          : row.kind,
      );
    expect(rowsAt(undefined, "input-streaming")).toStrictEqual([
      {
        activity: "Starting a task",
        id: step,
        name: "Price check",
        sessionId: undefined,
      },
    ]);
    expect(
      rowsAt({ exitCode: 0, handOffs: [{ kind: "created", sessionId: task }] }),
    ).toStrictEqual([
      {
        activity: "Starting a task",
        id: step,
        name: "Price check",
        sessionId: task,
      },
    ]);
    expect(rowsAt({ exitCode: 1 })).toStrictEqual(["activity"]);
  });

  it("names a task's card from what its call tells it to do when the call gives no name", () => {
    const named = (command: string) =>
      turnsOf(
        [
          typed("Check prices"),
          message("assistant", (id) => [
            call(
              id,
              "bash",
              { activity: "Starting a task", command },
              undefined,
              "input-available",
            ),
          ]),
        ],
        { isRunning: true },
      )[0]?.rows.flatMap((row) => (row.kind === "task" ? [row.name] : []));
    expect(
      named(
        "instrument task new --on 'Mac Studio' <<'EOF'\nRun the nightly build and say what it printed at the end\nEOF",
      ),
    ).toStrictEqual(["Run the nightly build and say what it printed at…"]);
    // Still being typed, it has said nothing to name the task by.
    expect(
      named("instrument task new --on 'Mac Studio' <<'EOF'\nRun the nigh"),
    ).toStrictEqual([undefined]);
  });

  it("gives way to a card asking the person", () => {
    const turn = (output: unknown) =>
      turnsOf(
        [
          typed("Tidy my phone"),
          message("assistant", (id) => [
            call(
              id,
              "write_file",
              { activity: "Writing", content: "a", filePath: "/a.md" },
              { filePath: "/a.md", isNewFile: true },
            ),
            call(id, "choose", { questions: [] }, output, "output-available"),
          ]),
        ],
        { isRunning: false },
      )[0];
    const waiting = turn({ asked: true });
    expect(waiting && workCardOf(waiting)).toBeUndefined();
    expect(waiting && workCardTurnOf([waiting])).toBeUndefined();
  });

  it.each([
    [
      "a permission card",
      "ask_permission",
      { kind: "folder", state: "asked", target: "/b" },
    ],
    ["a card a command put up", "bash", { asks: ["ask"], exitCode: 1 }],
  ])("gives way to %s the turn ended on", (_, tool, output) => {
    const turn = (stepOutput: unknown) =>
      turnsOf(
        [
          typed("Tidy my phone"),
          message("assistant", (id) => [
            call(
              id,
              "write_file",
              { activity: "Writing", content: "a", filePath: "/a.md" },
              { filePath: "/a.md", isNewFile: true },
            ),
            call(id, tool, { activity: "Writing" }, stepOutput),
          ]),
        ],
        { isRunning: false },
      )[0];
    const waiting = turn(output);
    expect(waiting && workCardOf(waiting)).toBeUndefined();
    const ran = turn({ exitCode: 0, state: "allowed", target: "/b" });
    expect(ran && workCardOf(ran)?.kind).toBe("files");
  });

  it("gives way to a task's card, which carries its own", () => {
    const task = StoreId.newSessionId();
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "web_search", { activity: "Looking", query: "x" }),
          call(
            id,
            "bash",
            { command: "task new" },
            { exitCode: 0, handOffs: [{ kind: "created", sessionId: task }] },
          ),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn && workCardOf(turn)).toBeUndefined();
  });

  it("keeps one card up across a message sent mid-turn", () => {
    const wrote = (id: Parameters<typeof call>[0], filePath: string) =>
      call(id, "write_file", { activity: "Writing", content: "a", filePath });
    const midTurn = message("user", (id) => [
      said(id, "Also this"),
      {
        data: { text: MID_TURN_NOTE },
        metadata: meta(id),
        type: "data-intent",
      } as SessionMessagePart.Type,
    ]);
    const before = [
      typed("Do the thing"),
      message("assistant", (id) => [wrote(id, "/a.md")]),
      midTurn,
    ];
    const cardIn = (after: Parameters<typeof turnsOf>[0]) => {
      const turns = turnsOf([...before, ...after], { isRunning: true });
      return turns.findIndex((turn) => turn.id === workCardTurnOf(turns));
    };
    expect(cardIn([])).toBe(0);
    expect(cardIn([message("assistant", (id) => [wrote(id, "/b.md")])])).toBe(
      1,
    );
    // Words in the turn still working end the card.
    expect(cardIn([message("assistant", (id) => [said(id, "On it.")])])).toBe(
      -1,
    );
  });

  const waitingOf = (turns: Turn[]) =>
    turns.map((turn) => (turn.queued ? "queued" : turn.phase));

  it("queues every message sent while a step goes on above them", () => {
    const working = message("assistant", (id) => [
      call(id, "bash", { command: "sleep 9" }, undefined, "input-available"),
    ]);
    const turns = turnsOf(
      [typed("One"), working, typed("Also this"), typed("And this")],
      { isRunning: true },
    );
    expect(waitingOf(turns)).toEqual(["working", "queued", "queued"]);
    expect(turns[0]?.live?.kind).toBe("activity");
    expect(turns[2]?.live).toBeUndefined();
  });

  it("queues messages behind a thought going on above them, with Thinking only there", () => {
    const thinking = message("assistant", (id) => [
      {
        metadata: meta(id),
        state: "streaming",
        text: "Let me think.",
        type: "reasoning",
      } as SessionMessagePart.Type,
    ]);
    const turns = turnsOf([typed("One"), thinking, typed("Also this")], {
      isRunning: true,
    });
    expect(waitingOf(turns)).toEqual(["working", "queued"]);
    expect(turns[0]?.live?.kind).toBe("thinking");
  });

  it("queues messages behind a reply that has nothing in it yet, with Thinking only there", () => {
    const opened = message(
      "assistant",
      (id) => [
        { metadata: meta(id), type: "step-start" } as SessionMessagePart.Type,
      ],
      { finishedAt: undefined },
    );
    const turns = turnsOf([typed("One"), opened, typed("Also this")], {
      isRunning: true,
    });
    expect(waitingOf(turns)).toEqual(["working", "queued"]);
    expect(turns[0]?.live?.kind).toBe("thinking");
  });

  describe("a wake that lands while a reply's request is out", () => {
    const wake = () =>
      message("user", (id) => [
        {
          data: { changes: [] },
          metadata: meta(id),
          type: "data-layoutChanges",
        } as unknown as SessionMessagePart.Type,
      ]);
    const open = (build: (id: StoreId.Message) => SessionMessagePart.Type[]) =>
      message("assistant", build, { finishedAt: undefined });

    it("stays in the turn between its words and its next call", () => {
      const turns = turnsOf(
        [typed("One"), open((id) => [said(id, "Checking now.")]), wake()],
        { isRunning: true },
      );
      expect(waitingOf(turns)).toEqual(["working"]);
    });

    it("leaves a message sent before it queued", () => {
      const turns = turnsOf(
        [typed("One"), open(() => []), typed("Also this"), wake()],
        { isRunning: true },
      );
      expect(waitingOf(turns)).toEqual(["working", "queued"]);
    });

    it("leaves the thought going on open to read", () => {
      const thinking = open((id) => [
        {
          metadata: meta(id),
          state: "streaming",
          text: "Let me think.",
          type: "reasoning",
        } as SessionMessagePart.Type,
      ]);
      const [turn] = turnsOf([typed("One"), thinking, wake()], {
        isRunning: true,
      });
      expect(turn?.live).toMatchObject({
        kind: "thinking",
        thought: { tool: "reasoning" },
      });
    });
  });

  it("puts the agent on the first message when nothing above it is going, the rest queued", () => {
    const finished = message("assistant", (id) => [
      call(id, "bash", { command: "sleep 9" }, { exitCode: 0 }),
      said(id, "Done."),
    ]);
    const turns = turnsOf(
      [typed("One"), finished, typed("Next"), typed("Also this")],
      { isRunning: true },
    );
    expect(waitingOf(turns)).toEqual(["done", "working", "queued"]);
    expect(turns[1]?.live?.kind).toBe("thinking");
  });

  // Messages that waited for a turn to end and went to the agent together
  // are one turn: their bubbles over the one reply that answers them.
  it("draws messages sent together as one turn, each of them its own bubble", () => {
    const first = typed("Then summarize it");
    const second = message("user", (id) => [said(id, "And draft an email")], {
      sentWith: first.id,
    });
    const turns = turnsOf(
      [
        typed("Compare the prices"),
        message("assistant", (id) => [said(id, "Here they are.")]),
        first,
        second,
        message("assistant", (id) => [said(id, "Done both.")]),
      ],
      { isRunning: false },
    );
    expect(turns).toHaveLength(2);
    expect(turns[1]?.opener?.text?.text).toBe("Then summarize it");
    expect(turns[1]?.alsoSent?.map((opener) => opener.text?.text)).toEqual([
      "And draft an email",
    ]);
    expect(turns[1]?.rows.map((row) => row.kind)).toEqual(["text"]);
  });

  it("queues nothing once the chat stops", () => {
    const working = message("assistant", (id) => [
      call(id, "bash", { command: "sleep 9" }, undefined, "input-available"),
    ]);
    const turns = turnsOf([typed("One"), working, typed("Also this")], {
      isRunning: false,
    });
    expect(turns.map((turn) => turn.queued)).toEqual([false, false]);
  });

  it("stays the working line between an activity's calls", () => {
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => [
          call(id, "bash", { activity: "Browsing" }, { exitCode: 0 }),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn?.live?.kind).toBe("activity");
  });

  it.each(["", "  \n", "```", "```\n```", "~~~"])(
    "draws no row for a reply of only %j",
    (text) => {
      const [turn] = turnsOf(
        [typed("Do the thing"), message("assistant", (id) => [said(id, text)])],
        { isRunning: false },
      );
      expect(turn?.rows).toEqual([]);
    },
  );

  describe("between activities", () => {
    const browsed = (id: Parameters<typeof call>[0]) =>
      drove(
        id,
        { activity: "Browsing", command: "agent-browser open a.example" },
        { changesPage: true, url: "https://a.example/" },
      );
    const addingUp = (id: Parameters<typeof call>[0], activity = "Adding up") =>
      call(
        id,
        "bash",
        { activity, command: "sleep 5" },
        undefined,
        "input-available",
      );
    const cardAfter = (
      ...parts: ((
        id: StoreId.Message,
      ) => SessionMessagePart.Type | SessionMessagePart.Type[])[]
    ) => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => parts.flatMap((part) => part(id))),
        ],
        { isRunning: true },
      );
      return turn && workCardOf(turn);
    };

    it("keeps the card of the activity before while a new one has nothing to show", () => {
      expect(cardAfter(browsed)?.kind).toBe("page");
      expect(cardAfter(browsed, addingUp)?.kind).toBe("page");
    });

    it("keeps it through several activities with nothing to show", () => {
      expect(
        cardAfter(browsed, addingUp, (id) => addingUp(id, "Checking"))?.kind,
      ).toBe("page");
    });

    it("gives way to the first card the new activity has", () => {
      expect(
        cardAfter(browsed, addingUp, (id) =>
          call(id, "write_file", {
            activity: "Writing",
            content: "a",
            filePath: "/a.md",
          }),
        )?.kind,
      ).toBe("files");
    });

    it("ends at what the agent says between them, until the next activity shows something", () => {
      const spoke = (id: StoreId.Message) => said(id, "Now the next page.");
      expect(cardAfter(browsed, spoke)).toBeUndefined();
      expect(cardAfter(browsed, spoke, addingUp)).toBeUndefined();
      expect(cardAfter(browsed, spoke, browsed)?.kind).toBe("page");
    });

    it("goes for a task's card, and doesn't come back for an activity after it", () => {
      const started = (id: StoreId.Message) =>
        call(
          id,
          "bash",
          { command: "task new" },
          {
            exitCode: 0,
            handOffs: [{ kind: "created", sessionId: StoreId.newSessionId() }],
          },
        );
      expect(cardAfter(browsed, started, addingUp)).toBeUndefined();
    });

    it("holds across a wake", () => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => browsed(id)),
          message("user", (id) => [
            {
              data: { date: "2026-11-06" },
              metadata: meta(id),
              type: "data-dateChange",
            } as SessionMessagePart.Type,
          ]),
          message("assistant", (id) => [addingUp(id)]),
        ],
        { isRunning: true },
      );
      expect(turn && workCardOf(turn)?.kind).toBe("page");
    });
  });

  describe("words still arriving with nothing in them", () => {
    const searched = (id: Parameters<typeof call>[0]) =>
      drove(
        id,
        { activity: "Looking", command: "agent-browser open https://a.test" },
        { changesPage: true, url: "https://a.test/" },
        {},
      );

    it.each(["", "  \n", "```", "~~~"])(
      "leave the card and the working line as they were for %j",
      (text) => {
        const [turn] = turnsOf(
          [
            typed("Do the thing"),
            message("assistant", (id) => [
              ...searched(id),
              said(id, text, "streaming"),
            ]),
          ],
          { isRunning: true },
        );
        expect(turn && shape(turn)).toEqual(["activity: Looking x1"]);
        expect(turn && workCardOf(turn)?.kind).toBe("page");
        expect(turn?.live?.kind).toBe("activity");
      },
    );

    it("draw no row and leave Thinking up before there is any work", () => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [said(id, "", "streaming")]),
        ],
        { isRunning: true },
      );
      expect(turn?.rows).toEqual([]);
      expect(turn?.live?.kind).toBe("thinking");
    });

    it("let the next call join the activity it follows", () => {
      const [turn] = turnsOf(
        [
          typed("Do the thing"),
          message("assistant", (id) => [
            ...searched(id),
            said(id, "\n", "streaming"),
            ...searched(id),
          ]),
        ],
        { isRunning: true },
      );
      expect(turn && shape(turn)).toEqual(["activity: Looking x2"]);
    });

    it("give way to the row of the first words, under the same id", () => {
      const going = message("assistant", (id) => [
        ...searched(id),
        said(id, "Found", "streaming"),
      ]);
      const [turn] = turnsOf([typed("Do the thing"), going], {
        isRunning: true,
      });
      expect(turn && shape(turn)).toEqual([
        "activity: Looking x1",
        "text: Found",
      ]);
      expect(turn?.rows[1]?.id).toBe(going.parts.at(-1)?.metadata.id);
      expect(turn && workCardOf(turn)).toBeUndefined();
      expect(turn?.live?.kind).toBe("writing");
    });
  });

  it("shows a file a command changed, from what the disk told", () => {
    const step = StoreId.newPartId();
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => {
          const bash = call(
            id,
            "bash",
            { activity: "Building", command: "python build.py" },
            { exitCode: 0 },
          );
          return [
            {
              ...bash,
              metadata: { ...bash.metadata, id: step },
            } as SessionMessagePart.Type,
            {
              data: {
                apps: [],
                counts: [{ count: 9, label: "rows added" }],
                files: [
                  { change: "created", path: "/work/report.md", via: "disk" },
                ],
                hosts: [],
                settled: true,
                step,
              },
              metadata: meta(id),
              type: "data-stepFacts",
            } as SessionMessagePart.Type,
          ];
        }),
      ],
      { isRunning: true },
    );
    const card = turn && workCardOf(turn);
    expect(card?.kind).toBe("files");
    expect(card?.changedFile).toEqual({
      isNew: true,
      path: "/work/report.md",
    });
  });

  it("shows no card for a command that changed several files", () => {
    const step = StoreId.newPartId();
    const [turn] = turnsOf(
      [
        typed("Do the thing"),
        message("assistant", (id) => {
          const bash = call(
            id,
            "bash",
            { activity: "Building", command: "python build.py" },
            { exitCode: 0 },
          );
          return [
            {
              ...bash,
              metadata: { ...bash.metadata, id: step },
            } as SessionMessagePart.Type,
            {
              data: {
                apps: [],
                counts: [],
                files: [
                  { change: "created", path: "/work/a.md", via: "disk" },
                  { change: "created", path: "/work/b.md", via: "disk" },
                ],
                hosts: [],
                settled: true,
                step,
              },
              metadata: meta(id),
              type: "data-stepFacts",
            } as SessionMessagePart.Type,
          ];
        }),
      ],
      { isRunning: true },
    );
    expect(turn && workCardOf(turn)).toBeUndefined();
  });
});

describe("the sites a turn shows", () => {
  it.each([
    ["those its browser was on", ["shop.example"], ["shop.example"]],
    ["those its searches read, with none opened", [], ["a.example"]],
  ])("are %s", (_name, hosts, shown) => {
    const step = StoreId.newPartId();
    const [turn] = turnsOf(
      [
        typed("Find a planter"),
        message("assistant", (id) => {
          const browse = call(
            id,
            "bash",
            { activity: "Looking at planters", command: "agent-browser open" },
            { exitCode: 0 },
          );
          return [
            call(
              id,
              "web_search",
              { query: "planter" },
              {
                results: { sources: [{ url: "https://a.example/1" }] },
                state: "success",
              },
            ),
            {
              ...browse,
              metadata: { ...browse.metadata, id: step },
            } as SessionMessagePart.Type,
            {
              data: {
                apps: [],
                counts: [],
                files: [],
                hosts,
                settled: true,
                step,
              },
              metadata: meta(id),
              type: "data-stepFacts",
            } as SessionMessagePart.Type,
          ];
        }),
      ],
      { isRunning: false },
    );
    expect(turn?.sites).toEqual(shown);
  });
});

describe("what a step carries", () => {
  const stepOf = (
    input: Record<string, unknown>,
    output: unknown,
    tool = "bash",
  ) => {
    const light = message("assistant", (id) => [call(id, tool, input, output)]);
    const [step] = light.parts;
    return step?.type === "step" ? step : undefined;
  };

  it.each([
    ["a nonzero exit", { exitCode: 1 }, "failed"],
    ["a zero exit", { exitCode: 0 }, "done"],
    ["a failure the tool reported", { state: "failure" }, "failed"],
  ])("reads %s as a status", (_name, output, status) => {
    expect(stepOf({ command: "x" }, output)?.status).toBe(status);
  });

  it("leaves out what a call returned", () => {
    const step = stepOf(
      { command: "cat big" },
      { exitCode: 0, output: "x".repeat(10_000) },
    );
    expect(JSON.stringify(step)).not.toContain("xxxx");
  });

  it("carries the sites a search came back from and a page read reached, and shows them on no card", () => {
    const searched = stepOf(
      { query: "x" },
      {
        results: {
          sources: [
            { url: "https://www.a.example/1" },
            { url: "https://a.example/2" },
            { url: "https://b.example/" },
            { url: "file:///x.pdf" },
          ],
        },
        state: "success",
      },
      "web_search",
    );
    expect(searched?.sites).toEqual(["a.example", "b.example"]);
    expect(searched?.shows).toBeUndefined();
    const read = stepOf({ url: "https://c.example/p" }, undefined, "web_fetch");
    expect(read?.sites).toEqual(["c.example"]);
    expect(read?.shows).toBeUndefined();
    expect(
      stepOf({ url: "https://c.example/p" }, { state: "failure" }, "web_fetch")
        ?.sites,
    ).toBeUndefined();
  });

  const HEALTH = "/w/Projects/Health/Apple Health";

  it.each([
    ["a file in quotes", `head -5 "${HEALTH}/Sleep 2027.csv"`, true],
    ["an escaped space", String.raw`ls /w/Projects/Health/Apple\ Health`, true],
    ["the folder gone into", `cd '${HEALTH}' && ls`, true],
    ["only its words", "echo 'Apple Health is connected'", undefined],
    ["a longer name", "cat '/w/Apple Healthcare.csv'", undefined],
  ])(
    "knows whether a command naming %s reads Apple Health",
    (_name, command, reads) => {
      expect(stepOf({ command }, { exitCode: 0 })?.readsHealth).toBe(reads);
      expect(stepOf({ command }, { exitCode: 1 })?.readsHealth).toBeUndefined();
    },
  );

  it.each([
    ["in quotes", "cat '/w/Projects/Spring fair/plan.md'", ["Spring fair"]],
    ["escaped", String.raw`ls /w/Projects/Spring\ fair/`, ["Spring fair"]],
    ["at its end", 'ls "/w/Projects/Harbor"', ["Harbor"]],
    ["before another command", "ls /w/Projects/Harbor && pwd", ["Harbor"]],
    [
      "twice",
      "cp /w/Projects/A/x /w/Projects/B/x; ls /w/Projects/A/",
      ["A", "B"],
    ],
    ["from the folder they are in", "cat Projects/Harbor/menu.md", ["Harbor"]],
    [
      "by Apple Health's folder",
      "ls '/w/Projects/Health/Apple Health'",
      undefined,
    ],
    ["only as a list", "ls /w/Projects/", undefined],
    ["in a longer name", "ls /w/MyProjects/Harbor/", undefined],
  ])("knows the projects a command names %s", (_, command, projects) => {
    expect(stepOf({ command }, { exitCode: 0 })?.projects).toEqual(projects);
    expect(stepOf({ command }, { exitCode: 1 })?.projects).toBeUndefined();
  });

  it("marks a turn with the projects it reached other than the chat's own", () => {
    const messages = [
      typed("Compare the two menus"),
      message("assistant", (id) => [
        call(
          id,
          "bash",
          {
            command: "cat /w/Projects/Harbor/menu.md /w/Projects/Cafe/menu.md",
          },
          { exitCode: 0 },
        ),
        said(id, "They share four dishes."),
      ]),
    ];
    const turnIn = (projects: string[]) =>
      turnsOf(messages, {
        isRunning: false,
        personFiles: {
          appFolders: [],
          chatId: ChatIdSchema.parse("a-chat"),
          files: [],
          folders: [],
          projects,
        },
      })[0];
    expect(turnIn([])?.projects).toEqual(["Harbor", "Cafe"]);
    // Filed under one since, though its messages are the same.
    expect(turnIn(["Cafe"])?.projects).toEqual(["Harbor"]);
  });

  it("says a read of an Apple Health file is one, and marks its turn", () => {
    const filePath = `${HEALTH}/About these files.md`;
    expect(
      stepOf({ filePath }, { filePath, state: "exists" }, "read_file")
        ?.readsHealth,
    ).toBe(true);
    const [turn] = turnsOf(
      [
        typed("How did I sleep?"),
        message("assistant", (id) => [
          call(id, "read_file", { filePath }, { filePath, state: "exists" }),
          call(id, "bash", { command: "date" }, { exitCode: 0 }),
        ]),
      ],
      { isRunning: false },
    );
    expect(turn?.readsHealth).toBe(true);
  });

  it("reads nothing a shell call shows from its words", () => {
    expect(
      stepOf(
        { command: "agent-browser open https://a.example" },
        { exitCode: 0 },
      )?.shows,
    ).toBeUndefined();
  });

  it("shows the page a shell call's facts say it drove, whatever program ran", () => {
    const ran = (output: unknown) =>
      turnsOf(
        [
          typed("look"),
          message("assistant", (id) =>
            drove(
              id,
              { activity: "Scraping", command: "python3 scrape.py" },
              { changesPage: true, url: "https://a.example/orders" },
              output,
            ),
          ),
        ],
        { isRunning: true },
      )[0];
    const done = ran({ exitCode: 0 });
    const row = done?.rows[0];
    expect(row?.kind === "activity" && row.steps[0]?.shows).toEqual({
      changesPage: true,
      kind: "page",
      url: "https://a.example/orders",
    });
    expect(done && workCardOf(done)?.kind).toBe("page");
    // A call that failed shows nothing.
    const failed = ran({ exitCode: 1 });
    expect(failed && workCardOf(failed)).toBeUndefined();
  });
});

describe("a failed attempt", () => {
  const failed = () =>
    message(
      "assistant",
      (id) => [
        { metadata: meta(id), type: "step-start" } as SessionMessagePart.Type,
      ],
      {
        error: {
          classification: "transient",
          kind: "provider",
          message: "fetch failed",
        },
      },
    );
  const retry = (words?: string) =>
    message("assistant", (id) => [
      { metadata: meta(id), type: "step-start" } as SessionMessagePart.Type,
      ...(words === undefined ? [] : [said(id, words)]),
    ]);
  const errorRows = (messages: TranscriptMessage[]) =>
    (
      turnsOf([typed("Do the thing"), ...messages], { isRunning: true })[0]
        ?.rows ?? []
    ).flatMap((row) => (row.kind === "error" ? [row.isLatestAttempt] : []));

  it.each([
    ["stands as the last message", () => [failed()], [true]],
    [
      "stands above a retry that has said nothing",
      () => [failed(), retry()],
      [true],
    ],
    ["goes once the retry says something", () => [failed(), retry("Hi")], []],
    [
      "gives way to a retry that failed too",
      () => [failed(), failed()],
      [true],
    ],
    [
      "gives way when two retries are past it",
      () => [failed(), failed(), retry()],
      [true],
    ],
  ])("%s", (_name, messages, expected) => {
    expect(errorRows(messages())).toEqual(expected);
  });
});

describe("a chat the app closed on", () => {
  const closedCall = (id: StoreId.Message) =>
    ({
      ...call(id, "bash", {}, undefined, "output-error"),
      // Earlier builds wrote the first sentence alone.
      errorText: "This action was interrupted when the app closed.",
    }) as SessionMessagePart.Type;
  const question = () => message("user", (id) => [said(id, "Send the email")]);
  const cutOffRows = (messages: TranscriptMessage[], isRunning = false) =>
    turnsOf(messages, { isRunning, sessionId }, new Map()).flatMap((turn) =>
      turn.rows.filter(
        (row) => row.kind === "error" && row.draws === "cut-off",
      ),
    );

  it("offers to carry on from a call left unfinished, only while nothing follows", () => {
    const sent = question();
    const reply = message("assistant", (id) => [closedCall(id)], {
      finishReason: "tool-calls",
    });
    expect(cutOffRows([sent, reply])).toHaveLength(1);
    expect(cutOffRows([sent, reply], true)).toHaveLength(0);
    expect(cutOffRows([sent, reply, question()])).toHaveLength(0);
    const [turn] = turnsOf(
      [sent, reply],
      { isRunning: false, sessionId },
      new Map(),
    );
    expect(turn?.phase).toBe("interrupted");
  });

  const tasksNote = (
    stoppedBy: "app" | "person" | null = "app",
    more: { foundAtLaunch?: true; quiet?: true } = {},
  ) =>
    message("user", (id) => [
      {
        data: {
          events: [
            {
              sessionId: StoreId.newSessionId(),
              status: "done",
              ...(stoppedBy && { stoppedBy }),
              title: "Audit the vault",
            },
          ],
          ...more,
        },
        metadata: meta(id),
        type: "data-taskEvent",
      } as SessionMessagePart.Type,
    ]);
  const cutOffReply = () =>
    message("assistant", (id) => [said(id, "I am sending")], {
      error: {
        appClosed: true,
        kind: "aborted",
        message: "Aborted",
        reason: "quit",
      },
    });
  const finishedReply = () =>
    message("assistant", (id) => [said(id, "I started a task on it.")], {
      finishReason: "stop",
    });
  /** Each row that offers to go on, in the order drawn, over one cache. */
  const offersIn = (
    messages: TranscriptMessage[],
    { cache = new Map(), isRunning = false } = {},
  ) =>
    turnsOf(messages, { isRunning, sessionId }, cache).flatMap((turn) =>
      turn.rows.flatMap((row) =>
        row.kind === "error" && row.draws === "cut-off"
          ? ["reply"]
          : row.kind === "note" && row.continues
            ? ["note"]
            : [],
      ),
    );

  it.each([
    ["a reply cut off in its words", cutOffReply, "reply"],
    [
      "a reply cut off in a call",
      () =>
        message("assistant", (id) => [closedCall(id)], {
          finishReason: "tool-calls",
        }),
      "reply",
    ],
    ["a finished reply", finishedReply, "note"],
  ])("offers to go on once after %s and its tasks", (_name, reply, offer) => {
    const messages = [question(), reply(), tasksNote()];
    expect(offersIn(messages)).toEqual([offer]);
    // Closed on again before anyone went on.
    expect(offersIn([...messages, tasksNote()])).toEqual([offer]);
    expect(offersIn(messages, { isRunning: true })).toEqual([]);

    const cache = new Map();
    offersIn(messages, { cache });
    expect(offersIn([...messages, question()], { cache })).toEqual([]);
    expect(offersIn(messages, { cache })).toEqual([offer]);
  });

  it.each([
    ["a task that finished", () => tasksNote(null)],
    ["a message the person typed", question],
  ])(
    "offers to go on from a cut-off reply past %s meanwhile",
    (_name, landed) => {
      const sent = question();
      const reply = cutOffReply();
      const messages = [sent, reply, landed()];
      // The app closed once it had landed.
      Object.assign(reply.metadata, { finishedAt: tick() });
      expect(offersIn(messages)).toEqual(["reply"]);
      expect(offersIn([...messages, tasksNote()])).toEqual(["reply"]);
    },
  );

  it("offers to go on from a message nothing answered", () => {
    expect(offersIn([question(), tasksNote()])).toEqual(["note"]);
  });

  it("offers to go on from a task a launch found had ended, and keeps its line once the person writes", () => {
    const found = tasksNote(null, { foundAtLaunch: true, quiet: true });
    const messages = [question(), finishedReply(), found];
    expect(offersIn(messages)).toEqual(["note"]);
    expect(offersIn([question(), cutOffReply(), found])).toEqual(["reply"]);

    const goneOn = [...messages, question(), finishedReply()];
    expect(offersIn(goneOn)).toEqual([]);
    expect(
      turnsOf(goneOn, { isRunning: false, sessionId })
        .flatMap(({ rows }) => rows)
        .map(({ kind }) => kind),
    ).toEqual(["text", "note", "text"]);
  });

  it("offers nothing after tasks the person stopped", () => {
    expect(
      offersIn([question(), finishedReply(), tasksNote("person")]),
    ).toEqual([]);
  });
});

describe("a summary being written", () => {
  /** The mark the running turn holds on the session's newest message. */
  const summarizing = (id: StoreId.Message) =>
    ({
      data: {},
      metadata: meta(id),
      type: "data-summarizing",
    }) as SessionMessagePart.Type;

  it.each([
    [
      "before any work",
      () => [message("user", (id) => [said(id, "Go on"), summarizing(id)])],
      "thinking",
    ],
    [
      "between an activity's calls",
      () => [
        typed("Go on"),
        message("assistant", (id) => [
          call(id, "web_search", { activity: "Looking", query: "x" }),
          summarizing(id),
        ]),
      ],
      "activity",
    ],
  ])("is named on the working line %s", (_, messages, kind) => {
    const [turn] = turnsOf(messages(), { isRunning: true });
    expect(turn?.live).toMatchObject({ kind, summarizing: true });
  });

  it("is not named once the mark has gone", () => {
    const [turn] = turnsOf(
      [
        typed("Go on"),
        message("assistant", (id) => [
          call(id, "web_search", { activity: "Looking", query: "x" }),
        ]),
      ],
      { isRunning: true },
    );
    expect(turn?.live).not.toHaveProperty("summarizing");
  });
});

describe("a folded turn's failed work", () => {
  const imageCalls = (...outputs: object[]) =>
    message("assistant", (id) => [
      ...outputs.map((output) =>
        call(id, "generate_image", { activity: "Drawing" }, output),
      ),
      said(id, "About that image."),
    ]);
  const failed = {
    errorMessage: "No credits",
    errorType: "api-call",
    state: "failure",
  };
  const made = { images: [{ filePath: "/w/cat.png" }], state: "success" };
  const workFailed = (...messages: TranscriptMessage[]) => {
    const [turn] = turnsOf(messages, { isRunning: false, sessionId });
    expect(turn?.foldedRowIds.size).toBeGreaterThan(0);
    return turn?.workFailed ?? false;
  };

  it("is marked when its one call failed", () => {
    expect(workFailed(typed("Draw a cat"), imageCalls(failed))).toBe(true);
  });

  it("is not marked once a call worked", () => {
    expect(workFailed(typed("Draw a cat"), imageCalls(failed, made))).toBe(
      false,
    );
  });
});

describe("imageCardOf", () => {
  const image = (output: object) =>
    message("assistant", (id) => [
      call(id, "generate_image", { activity: "Drawing" }, output),
      said(id, "About that image."),
    ]);
  const noAccount = () =>
    image({ errorType: "no-image-model", state: "failure" });
  const refused = () =>
    image({
      errorType: "refused",
      refusal: { code: "trial-ended" },
      state: "failure",
    });
  const made = () =>
    image({ images: [{ filePath: "/w/cat.png" }], state: "success" });
  const talk = () => message("assistant", (id) => [said(id, "Sure.")]);

  /** Which message's turn the card is under, by its place in the list. */
  const cardIn = (...messages: TranscriptMessage[]) => {
    const card = imageCardOf(
      turnsOf(messages, { isRunning: false, sessionId }),
    );
    return (
      card && {
        isMadeSince: card.isMadeSince,
        under: messages.findIndex(({ id }) => id === card.turnId),
        why: card.part.output.errorType,
      }
    );
  };

  it("stays under its turn through what is said after it", () => {
    expect(
      cardIn(typed("Draw a cat"), noAccount(), typed("Never mind"), talk()),
    ).toEqual({ isMadeSince: false, under: 0, why: "no-image-model" });
  });

  it("goes to the newest turn that ended without its image", () => {
    expect(
      cardIn(typed("Draw a cat"), noAccount(), typed("Try again"), refused()),
    ).toEqual({ isMadeSince: false, under: 2, why: "refused" });
  });

  it("is none once the same turn got its image", () => {
    expect(cardIn(typed("Draw a cat"), noAccount(), made())).toBeUndefined();
  });

  it("stays above the image an account made, and goes once a plan did", () => {
    expect(
      cardIn(typed("Draw a cat"), noAccount(), typed("Now?"), made()),
    ).toEqual({ isMadeSince: true, under: 0, why: "no-image-model" });
    expect(
      cardIn(typed("Draw a cat"), refused(), typed("Now?"), made()),
    ).toBeUndefined();
  });
});

it("shows the first few sites a search came back from, each once", () => {
  expect(
    firstSearched([
      "docs.zendesk.com",
      "zendesk.com",
      "front.com",
      "g2.com",
      "zoho.com",
    ]),
  ).toEqual(["docs.zendesk.com", "front.com", "g2.com"]);
});

it("takes two people's pages on one host's domain for two sites", () => {
  expect(firstSearched(["ana.github.io", "ben.github.io"])).toEqual([
    "ana.github.io",
    "ben.github.io",
  ]);
});
