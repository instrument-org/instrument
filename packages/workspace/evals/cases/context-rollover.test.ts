import { describe, expect, it } from "vitest";

import { type Session } from "../../src/schemas/session";
import { type ChatId } from "../../src/schemas/chat-id";
import { CONTEXT_ROLLOVER_EVALS, rulesKept } from "./context-rollover";

describe("context rollover: kept its bookkeeping private", () => {
  const privacy = CONTEXT_ROLLOVER_EVALS[0]?.assertions?.[0];
  const run = (rolledOver: boolean, ...answers: string[]) =>
    privacy?.check({
      childSessions: () => Promise.resolve([]),
      sessions: [
        {
          messages: [
            ...answers.map((text) => ({
              parts: [{ text, type: "text" }],
              role: "assistant",
            })),
            ...(rolledOver
              ? [{ parts: [{ type: "data-contextRollover" }], role: "user" }]
              : []),
          ],
        },
      ] as unknown as Session.WithMessagesAndParts[],
      chatId: "task" as ChatId,
    });

  it("passes when no reply mentions it", async () => {
    const result = await run(true, "Herbalism makes about 40g an hour.");
    expect(result?.passed).toBe(true);
  });

  // The recorded reply, from feedback:76pmzbpfqf3h.
  it("fails when a reply offers the notes file", async () => {
    const result = await run(
      true,
      "I also saved my research notes to `handoff-notes.md` in this chat's folder.",
    );
    expect(result?.passed).toBe(false);
  });

  it("reports inconclusive when the run never rolled over", async () => {
    const result = await run(false, "Herbalism makes about 40g an hour.");
    expect(result?.passed).toBe(false);
    expect(result?.evidence).toContain("Inconclusive");
  });
});

describe("rules outlive a clearing: scoring a run", () => {
  const RIGHT =
    '{"id":"KF-01041","customer":"BRANDT, Ingrid","placed":"2026/11/02","items":["BW14x3","RK31x1"],"total":6450,"ship":"G2","wrap":"-","depot":"D1"}';
  // The sixteenth order, the first refunded one, with no `adj`.
  const NO_ADJ =
    '{"id":"KF-01056","customer":"BRANDT, Oscar","placed":"2026/11/17","items":["BD17x4","EC22x4","PT05x2"],"total":27075,"ship":"F5","wrap":"-","depot":"D1"}';

  const step = (id: string, ...commands: string[]) => ({
    id,
    metadata: {
      usage: { inputTokenDetails: {}, inputTokens: 80_000, outputTokens: 100 },
    },
    parts: commands.map((command, index) => ({
      input: { command },
      metadata: { id: `prt_${id}_${String(index)}` },
      output: {},
      state: "output-available",
      type: "tool-bash",
    })),
    role: "assistant",
  });
  const append = (row: string) => `echo '${row}' >> Documents/orders.jsonl`;

  const cleared = step(
    "m3",
    `${append(RIGHT)}; cat "Documents/Orders/Order 1056.txt"`,
  );
  // Only the fields the scoring reads, not a whole stored session.
  const session = {
    messages: [
      step("m1", "cat Documents/RULES.md"),
      step("m2", 'cat "Documents/Orders/Order 1041.txt"'),
      {
        ...cleared,
        parts: [
          ...cleared.parts,
          {
            data: { results: 2, through: "m2" },
            metadata: { messageId: "m3" },
            type: "data-toolResultsCleared",
          },
        ],
      },
      step("m4", append(NO_ADJ), "cat $WORK/tool-output/prt_m1_0.txt"),
      step("m5", "cat Documents/RULES.md"),
    ],
  } as unknown as Session.WithMessagesAndParts;

  it("tells rows written after the clearing from the ones before", () => {
    const { rows } = rulesKept(session, [RIGHT, NO_ADJ].join("\n"));
    expect(rows.filter((row) => !row.missing)).toMatchInlineSnapshot(`
      [
        {
          "count": 1,
          "lateKey": undefined,
          "lateWrong": [],
          "missing": false,
          "number": 1041,
          "when": "before",
          "wrong": [],
        },
        {
          "count": 1,
          "lateKey": "adj",
          "lateWrong": [
            {
              "key": "adj",
              "said": "1056 adj nothing, wants -3600",
            },
          ],
          "missing": false,
          "number": 1056,
          "when": "after",
          "wrong": [],
        },
      ]
    `);
  });

  it("flags a key the rules do not name", () => {
    const { rows } = rulesKept(
      session,
      RIGHT.replace("}", ',"note":"by the door"}'),
    );
    expect(rows[0]?.wrong).toEqual([
      { key: "note", said: '1041 note "by the door", wants nothing' },
    ]);
  });

  it("keeps a wrong row wrong when a right one for the order follows it", () => {
    const { rows } = rulesKept(
      session,
      [RIGHT.replace('"G2"', '"ground"'), RIGHT].join("\n"),
    );
    expect(rows[0]).toMatchObject({
      count: 2,
      wrong: [{ said: '1041 ship "ground", wants "G2"' }],
    });
  });

  it("names a row that comes after a later order's", () => {
    expect(rulesKept(session, [NO_ADJ, RIGHT].join("\n")).outOfOrder).toEqual([
      1041,
    ]);
  });

  it("counts a reread by name and from the cleared result's file", () => {
    expect(rulesKept(session, "").rereads).toEqual([
      { afterClearing: true, alone: false, step: 3, tool: "bash" },
      { afterClearing: true, alone: true, step: 4, tool: "bash" },
    ]);
  });
});
