import {
  parseMessage,
  StoreId,
  transcriptMessage,
  type TranscriptMessage,
  turnsOf,
} from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import {
  keptEditSources,
  keptRevisedMessages,
  revisedMessageKey,
} from "./message-edit-sources";

const sessionId = StoreId.newSessionId();
let clock = 0;

function said(role: "assistant" | "user", words: string): TranscriptMessage {
  const id = StoreId.newMessageId();
  const createdAt = new Date((clock += 1000));
  const light = transcriptMessage(
    // A stored message with only the fields a light message is made from.
    {
      id,
      metadata: {
        createdAt,
        sessionId,
        ...(role === "assistant" && {
          finishedAt: createdAt,
          modelId: "m",
          providerId: "p",
        }),
      },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
          },
          state: "done",
          text: words,
          type: "text",
        },
      ],
      role,
    } as unknown as Parameters<typeof transcriptMessage>[0],
  );
  if (!light) {
    throw new Error("Not a transcript message");
  }
  return light;
}

const MESSAGES = [
  said("user", "Tighten this:\n\nI am writing to you today."),
  said(
    "assistant",
    "Here it is.\n\n```message\nmessage: other\n\nI am writing to you.\n```",
  ),
  said("user", "Warmer?"),
  said("assistant", "Warmer:\n\n:::message\nI'm so glad to write to you.\n:::"),
  said("user", "Thanks!"),
];

it("gives each turn that wrote a message the text before it, newest first", () => {
  const turns = turnsOf(MESSAGES, { isRunning: false, sessionId });
  const sources = keptEditSources(new Map(), turns);
  expect(turns.map((turn) => sources.get(turn.id))).toMatchInlineSnapshot(`
    [
      [
        {
          "from": "person",
          "text": "Tighten this:

    I am writing to you today.",
        },
      ],
      [
        {
          "from": "person",
          "text": "Warmer?",
        },
        {
          "from": "draft",
          "text": "I am writing to you.",
        },
        {
          "from": "person",
          "text": "Tighten this:

    I am writing to you today.",
        },
      ],
      undefined,
    ]
  `);
});

it("reads a long paste as its words alone", () => {
  const turns = turnsOf(
    [
      said(
        "user",
        'Tighten this:\n\n<pasted_text chars="26">I am writing to you today.</pasted_text>',
      ),
      said(
        "assistant",
        "```message\nmessage: other\n\nI am writing to you.\n```",
      ),
    ],
    { isRunning: false, sessionId },
  );
  const [source] = [...keptEditSources(new Map(), turns).values()][0] ?? [];
  expect(source?.text).toContain("I am writing to you today.");
  expect(source?.text).not.toContain("pasted_text");
});

it("keeps a turn's sources while they read the same", () => {
  const kept = new Map();
  const options = { isRunning: true, sessionId };
  const [, before] = turnsOf(MESSAGES.slice(0, 4), options);
  const streamed = said(
    "assistant",
    "Warmer:\n\n:::message\nI'm so glad to write to you, truly.\n:::",
  );
  const [, after] = turnsOf([...MESSAGES.slice(0, 3), streamed], options);
  const first = before && keptEditSources(kept, [before]).get(before.id);
  const next = after && keptEditSources(kept, [after]).get(after.id);
  expect(first).toBeDefined();
  expect(next).toBe(first);
});

const slack = (to: string, body: string) =>
  `\`\`\`message\n---\nmessage: chat\nto: ${to}\nvia: Slack\n---\n${body}\n\`\`\``;

/** Which of the messages are replies whose one card folds. */
function foldedReplies(
  messages: TranscriptMessage[],
  revised: ReadonlySet<string>,
): number[] {
  return messages.flatMap((message, index) =>
    message.parts.some((part) => {
      const fence =
        part.type === "text" && /```message\n([^]*?)\n```/.exec(part.text);
      return (
        fence &&
        revised.has(
          revisedMessageKey(part.metadata.id, parseMessage(fence[1] ?? "")),
        )
      );
    })
      ? [index]
      : [],
  );
}

it("names each message a later card to the same recipient is made from, and no other", () => {
  const messages = [
    said("user", "Ask the garden club whether the plot fees cover water."),
    said(
      "assistant",
      slack(
        "Garden Club",
        "Do the yearly plot fees cover the water we use from the shared tap? I'm planning my beds for spring.",
      ),
    ),
    said("user", "just ask, no backstory"),
    said(
      "assistant",
      slack("Garden Club", "Is water included in what we pay for our plots?"),
    ),
    said("user", "also tell them I can bring the wheelbarrow on Sunday"),
    said(
      "assistant",
      slack("Garden Club", "I can bring my wheelbarrow this Sunday morning."),
    ),
    said("user", "mention the drought rules in the water one"),
    said(
      "assistant",
      slack(
        "Garden Club",
        "Is water included in what we pay for our plots? The city's drought rules start in May.",
      ),
    ),
    said("user", "ask Pat too"),
    said(
      "assistant",
      slack(
        "Pat",
        "Hi Pat, is water included in what we pay for our plots? The city's drought rules start in May.",
      ),
    ),
    said("user", "write a caption for the seedling sale photo"),
    said(
      "assistant",
      "```message\nmessage: other\n\nFresh seedlings, half off this weekend.\n```",
    ),
    said("user", "and one for the compost workshop"),
    said(
      "assistant",
      "```message\nmessage: other\n\nLearn to compost at the shed on Saturday morning.\n```",
    ),
  ];
  const turns = turnsOf(messages, { isRunning: false, sessionId });
  const kept = { current: new Set<string>() };
  const revised = keptRevisedMessages(
    kept,
    turns,
    keptEditSources(new Map(), turns),
  );
  expect(foldedReplies(messages, revised)).toEqual([3]);
  expect(
    keptRevisedMessages(kept, turns, keptEditSources(new Map(), turns)),
  ).toBe(revised);
});

it("leaves the newest card whole when it repeats an earlier one word for word", () => {
  const post = slack("Garden Club", "The seedling sale is on Saturday.");
  const messages = [
    said("user", "Announce the seedling sale."),
    said("assistant", post),
    said("user", "make the picture simpler"),
    said("assistant", post),
  ];
  const turns = turnsOf(messages, { isRunning: false, sessionId });
  const revised = keptRevisedMessages(
    { current: new Set() },
    turns,
    keptEditSources(new Map(), turns),
  );
  expect(foldedReplies(messages, revised)).toEqual([1]);
});
