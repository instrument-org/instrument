import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import {
  applyContextRollover,
  carriedReplyCharacters,
  contextRolloverBoundaryInForce,
  rolloverWindowDecision,
  contextRolloverWouldReclaim,
  refusalMayCutEarly,
} from "./apply-context-rollover";
import { sanitizeSurrogates } from "./sanitize-model-text";

const id = (value: string) => value as StoreId.Message;

const message = (
  messageId: string,
  role: "assistant" | "user",
  text = "hi",
): SessionMessage.WithParts =>
  ({
    id: id(messageId),
    metadata: {},
    parts: [{ metadata: {}, text, type: "text" }],
    role,
  }) as unknown as SessionMessage.WithParts;

const ids = (messages: readonly SessionMessage.WithParts[]) =>
  messages.map((entry) => entry.id);

const textOf = (entry: SessionMessage.WithParts | undefined) =>
  (entry?.parts ?? [])
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

const conversation = [
  message("u1", "user", "the constraint that still binds"),
  message("a1", "assistant"),
  message("u2", "user"),
  message("a2", "assistant"),
  message("u3", "user"),
  message("a3", "assistant"),
];

describe("applyContextRollover", () => {
  it("changes nothing when the session has never rolled over", () => {
    expect(
      ids(
        applyContextRollover({
          messages: conversation,
          rolledOverAfterMessageId: undefined,
        }),
      ),
    ).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
  });

  it("keeps every user message and drops the model's turns before the boundary", () => {
    expect(
      ids(
        applyContextRollover({
          messages: conversation,
          rolledOverAfterMessageId: id("a2"),
        }),
      ),
    ).toEqual(["u1", "u2", "u3", "a3"]);
  });

  it("leaves everything after the boundary untouched", () => {
    expect(
      ids(
        applyContextRollover({
          messages: conversation,
          rolledOverAfterMessageId: id("u1"),
        }),
      ),
    ).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
  });

  it("carries the whole history when the boundary names a message that is gone", () => {
    expect(
      ids(
        applyContextRollover({
          messages: conversation,
          rolledOverAfterMessageId: id("deleted"),
        }),
      ),
    ).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
  });

  it("drops the oldest user messages rather than carrying an unsendable history", () => {
    const huge = "x".repeat(30_000);
    const rolled = applyContextRollover({
      messages: [
        message("u1", "user", huge),
        message("u2", "user", huge),
        message("a1", "assistant"),
      ],
      rolledOverAfterMessageId: id("a1"),
    });

    // Both would be 60,000 characters against a 40,000 budget, so the older one
    // goes and the newest survives whole.
    expect(ids(rolled)).toEqual(["u2"]);
  });

  it("reclaims nothing worth having until model turns have built up", () => {
    // The loop this prevents: a task whose fixed parts already fill the window
    // is exhausted on every step, so without a floor it resets on every step,
    // deleting the work the model just did and making it repeat itself.
    expect(contextRolloverWouldReclaim([])).toBe(false);
    expect(
      contextRolloverWouldReclaim([
        message("u1", "user"),
        message("a1", "assistant"),
        message("a2", "assistant"),
        message("a3", "assistant"),
      ]),
    ).toBe(false);
  });

  it("is worth doing once enough model turns have built up", () => {
    expect(
      contextRolloverWouldReclaim([
        message("a1", "assistant"),
        message("a2", "assistant"),
        message("a3", "assistant"),
        message("a4", "assistant"),
      ]),
    ).toBe(true);
  });

  it("lets a refusal cut early once for each message the person writes", () => {
    const step = message("a1", "assistant");
    expect(refusalMayCutEarly([message("u1", "user"), step])).toBe(true);
    // Later in the turn a cut was made in, where another would be a loop.
    expect(refusalMayCutEarly([step])).toBe(false);
    // Nothing to cut but the message itself.
    expect(refusalMayCutEarly([message("u1", "user")])).toBe(false);
  });

  it("cuts the newest user message down rather than dropping it", () => {
    // The turn the model is being asked to answer. Dropped, the request reads
    // as though the user said nothing and gets answered out of older context.
    const rolled = applyContextRollover({
      messages: [
        message("u1", "user", `THE ASK${"y".repeat(50_000)}AND THE FOLLOW-UP`),
        message("a1", "assistant"),
      ],
      rolledOverAfterMessageId: id("a1"),
    });

    expect(ids(rolled)).toEqual(["u1"]);

    const text = textOf(rolled[0]);
    expect(text.startsWith("THE ASK")).toBe(true);
    expect(text.endsWith("AND THE FOLLOW-UP")).toBe(true);
    expect(/\[context rollover[^\]]*\]/.exec(text)?.[0]).toMatchInlineSnapshot(
      `"[context rollover omitted 10024 characters here; this bracketed line is not the user's text]"`,
    );
  });

  it("leaves a user message that fits the budget exactly as it was", () => {
    const original = message("u1", "user", "z".repeat(39_000));
    const rolled = applyContextRollover({
      messages: [original, message("a1", "assistant")],
      rolledOverAfterMessageId: id("a1"),
    });

    expect(ids(rolled)).toEqual(["u1"]);
    expect(rolled[0]).toBe(original);
  });

  it("spends the budget on the newest message before any older one", () => {
    const rolled = applyContextRollover({
      messages: [
        message("u1", "user", "the constraint that still binds"),
        message("u2", "user", "y".repeat(50_000)),
        message("a1", "assistant"),
      ],
      rolledOverAfterMessageId: id("a1"),
    });

    expect(ids(rolled)).toEqual(["u2"]);
  });

  it("keeps a text part that lies wholly inside the tail budget", () => {
    // Two text parts: the first straddles the tail boundary, the second sits
    // entirely inside the tail region and must survive whole. The second's
    // start has to fall within its own length of the boundary, because a part
    // further past it survives anyway through slice clamping.
    const twoParts = {
      id: id("u1"),
      parts: [
        { text: "a".repeat(40_000), type: "text" },
        { text: "b".repeat(15_000), type: "text" },
      ],
      role: "user",
    } as unknown as SessionMessage.WithParts;

    const rolled = applyContextRollover({
      messages: [twoParts, message("a1", "assistant")],
      rolledOverAfterMessageId: id("a1"),
    });

    const parts = rolled[0]?.parts ?? [];
    const first = parts[0]?.type === "text" ? parts[0].text : "";
    const second = parts[1]?.type === "text" ? parts[1].text : "";

    expect(first).toContain("[context rollover omitted");
    expect(second).toBe("b".repeat(15_000));
  });

  it("carries only what was typed and sent on every user message but the newest", () => {
    const sent = (messageId: string) =>
      ({
        id: id(messageId),
        parts: [
          { data: {}, type: "data-memory" },
          { data: {}, type: "data-viewContext" },
          { text: `asked in ${messageId}`, type: "text" },
          { data: {}, type: "data-attachments" },
          { data: {}, type: "data-browserStatus" },
          { data: {}, type: "data-backgroundProcesses" },
          { data: {}, type: "data-project" },
        ],
        role: "user",
      }) as unknown as SessionMessage.WithParts;

    const rolled = applyContextRollover({
      messages: [
        sent("u1"),
        message("a1", "assistant"),
        sent("u2"),
        message("a2", "assistant"),
      ],
      rolledOverAfterMessageId: id("a2"),
    });

    expect(
      rolled.map((entry) => [
        entry.id,
        entry.parts.map((part) => part.type).join(" "),
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "u1",
          "text data-attachments data-backgroundProcesses",
        ],
        [
          "u2",
          "data-memory data-viewContext text data-attachments data-browserStatus data-backgroundProcesses data-project",
        ],
      ]
    `);
  });

  it("leaves no half characters at the edges of the cut", () => {
    // The eleven trailing plain characters shift the tail's cut onto the low
    // half of an emoji, which is the half a plain slice would keep.
    const rolled = applyContextRollover({
      messages: [
        message("u1", "user", "🙈".repeat(20_000) + "x".repeat(11)),
        message("a1", "assistant"),
      ],
      rolledOverAfterMessageId: id("a1"),
    });

    const text = textOf(rolled[0]);
    expect(sanitizeSurrogates(text)).toBe(text);
  });

  describe("the model's own replies", () => {
    const reply = (
      messageId: string,
      parts: object[],
      metadata: object = {},
    ): SessionMessage.WithParts =>
      ({
        id: id(messageId),
        metadata,
        parts,
        role: "assistant",
      }) as unknown as SessionMessage.WithParts;
    const words = (text: string, more: object = {}) => ({
      metadata: {},
      text,
      type: "text",
      ...more,
    });
    const call = (callId: string, name = "bash") => ({
      input: {},
      output: "x",
      state: "output-available",
      toolCallId: callId,
      type: `tool-${name}`,
    });
    const roll = (
      messages: SessionMessage.WithParts[],
      replyCharacters?: number,
    ) =>
      applyContextRollover({
        messages,
        replyCharacters,
        rolledOverAfterMessageId: messages.at(-1)?.id,
      }).map((entry) => `${entry.id}: ${textOf(entry)}`);

    it("carries what was sent and what a turn ended on, where they stood", () => {
      const messages = [
        message("m1", "user", "compare the two"),
        reply("m2", [words("Let me look."), call("c1")]),
        reply("m3", [
          { text: "thinking", type: "reasoning" },
          words("The first is cheaper.", { metadata: { sentBy: "p1" } }),
          call("c2", "send_to_user"),
        ]),
        reply("m4", [call("c3"), words("The second has better cover.")]),
        message("m5", "user", "go with the second one"),
      ];

      expect(roll(messages, 1000)).toEqual([
        "m1: compare the two",
        "m3: The first is cheaper.",
        "m4: The second has better cover.",
        "m5: go with the second one",
      ]);
    });

    // `toUIMessages` leaves out words marked `sentBy`, a signature stands for
    // a reply no longer whole, and usage read as this window's would roll it
    // over again.
    it("carries the words without what described the request they came in", () => {
      const [, carried] = applyContextRollover({
        messages: [
          message("m1", "user"),
          reply(
            "m2",
            [
              words("Sent.", {
                metadata: { id: "p2", sentBy: "p1" },
                providerMetadata: { "claude-account": { signature: "s" } },
              }),
            ],
            { modelId: "m", usage: { inputTokens: 89_000 } },
          ),
        ],
        replyCharacters: 1000,
        rolledOverAfterMessageId: id("m2"),
      });

      expect(carried).toEqual(
        reply("m2", [words("Sent.", { metadata: { id: "p2" } })], {
          modelId: "m",
        }),
      );
    });

    it("leaves out a reply that failed, but not one the user stopped", () => {
      expect(
        roll(
          [
            message("m1", "user", "ask"),
            reply("m2", [words("Half a sen")], { error: { kind: "api-call" } }),
            reply("m3", [words("Timed ou")], {
              error: { kind: "aborted", reason: "timeout" },
            }),
            reply("m4", [words("Here is a long")], {
              error: { kind: "aborted" },
            }),
          ],
          1000,
        ),
      ).toEqual(["m1: ask", "m4: Here is a long"]);
    });

    it("spends the budget on the newest, cutting that one if it must", () => {
      const messages = [
        message("m1", "user", "ask"),
        message("m2", "assistant", "older"),
        message("m3", "assistant", "n".repeat(100)),
      ];

      expect(roll(messages, 104)).toEqual([
        "m1: ask",
        `m3: ${"n".repeat(100)}`,
      ]);
      expect(roll(messages, 10)[1]).toMatchInlineSnapshot(`
        "m3: nnnnn

        [context rollover omitted 90 characters here; this bracketed line is not your text]

        nnnnn"
      `);
    });

    it("leaves out replies older than the oldest user message carried", () => {
      expect(
        roll(
          [
            message("m1", "user", "x".repeat(30_000)),
            message("m2", "assistant", "to the dropped one"),
            message("m3", "user", "y".repeat(30_000)),
            message("m4", "assistant", "to the kept one"),
          ],
          1000,
        ).map((line) => line.slice(0, 20)),
      ).toEqual(["m3: yyyyyyyyyyyyyyyy", "m4: to the kept one"]);
    });

    it("reads a drawn boundary's budget from its mark", () => {
      const drawn = (data: object) => [
        message("m1", "user", "ask"),
        reply("m2", [words("answer"), { data, type: "data-contextRollover" }]),
      ];

      expect(roll(drawn({ carriedReplyCharacters: 1000 }))).toEqual([
        "m1: ask",
        "m2: answer",
      ]);
      expect(roll(drawn({}))).toEqual(["m1: ask"]);
    });

    describe("of a scheduled chat's runs", () => {
      const app = (messageId: string, part: object) =>
        ({
          id: id(messageId),
          metadata: {},
          parts: [part, { data: {}, type: "data-project" }],
          role: "user",
        }) as unknown as SessionMessage.WithParts;
      const run = (messageId: string, nudge?: number) =>
        app(messageId, { data: { nudge }, type: "data-scheduledRun" });
      const news = [
        message("m1", "user", "tell me of price changes"),
        run("m2"),
        message("m3", "assistant", "Rye went up."),
      ];
      /** Each message the window sends anything of, a run's date as "run". */
      const window = (
        messages: SessionMessage.WithParts[],
        replyCharacters?: number,
      ) =>
        applyContextRollover({
          messages,
          replyCharacters,
          rolledOverAfterMessageId: messages.at(-1)?.id,
        }).flatMap((entry) => {
          const dated = entry.parts.some(
            (part) => part.type === "data-scheduledRun" && part.data.dateOnly,
          );
          const said = dated ? "run" : textOf(entry);
          return said === "" ? [] : [`${entry.id}: ${said}`];
        });

      it("says when a run started once, above the replies carried of it", () => {
        expect(
          window(
            [
              ...news,
              app("m4", { data: {}, type: "data-taskEvent" }),
              run("m5", 1),
              message("m6", "assistant", "Oat too."),
              // Nothing of this run is carried, so nothing dates it.
              run("m7"),
              message("m8", "user", "thanks"),
              message("m9", "assistant", "Any time."),
              run("n1"),
            ],
            2000,
          ),
        ).toEqual([
          "m1: tell me of price changes",
          "m2: run",
          "m3: Rye went up.",
          "m6: Oat too.",
          "m8: thanks",
          "m9: Any time.",
        ]);
      });

      it.each([
        { after: [run("m3", 1)], name: "nudged on", told: ["m2"] },
        {
          after: [app("m3", { data: {}, type: "data-taskEvent" })],
          name: "woken by its task",
          told: ["m2"],
        },
        {
          after: [message("m3", "user", "thanks"), run("m4", 1)],
          name: "nudged on after the user wrote",
          told: ["m2"],
        },
        {
          after: [message("m3", "user", "thanks")],
          name: "the user wrote after",
          told: [],
        },
        // A task forked from the run has work of its own.
        {
          after: [app("m3", { data: {}, type: "data-fromChat" })],
          name: "a task was given its own work after",
          told: [],
        },
      ])("tells a run $name what to do: $told", ({ after, told }) => {
        const messages = [...news.slice(0, 2), ...after];
        const newest = messages.at(-1)?.id;
        expect(
          applyContextRollover({ messages, rolledOverAfterMessageId: newest })
            .filter(
              (entry) =>
                entry.id !== newest &&
                entry.parts.some(
                  (part) =>
                    part.type === "data-scheduledRun" && !part.data.dateOnly,
                ),
            )
            .map((entry) => entry.id),
        ).toEqual(told);
      });

      it("counts the date against the replies' budget", () => {
        const messages = [
          ...news,
          run("m4"),
          message("m5", "assistant", "No change."),
          run("m6"),
        ];
        expect(window(messages, 250)).toEqual([
          "m1: tell me of price changes",
          "m4: run",
          "m5: No change.",
        ]);
      });

      it("has the last run's newest steps that fit, at a fresh start alone", () => {
        const read = (messageId: string, output: string) =>
          ({
            ...message(messageId, "assistant", ""),
            parts: [
              {
                output,
                state: "output-available",
                toolCallId: messageId,
                type: "tool-bash",
              },
            ],
          }) as unknown as SessionMessage.WithParts;
        const messages = [
          message("m1", "user", "tell me of price changes"),
          run("m2"),
          read("m3", "an earlier run's list"),
          message("m4", "assistant", "Rye went up."),
          run("m5"),
          read("m6", "x".repeat(3000)),
          read("m7", "rye 3.80"),
          message("m8", "assistant", "No change."),
          message("m9", "user", "thanks"),
          read("n1", "a step for the person"),
          message("n2", "assistant", "Any time."),
          run("n3"),
        ];
        const steps = (freshStart: boolean) =>
          applyContextRollover({
            freshStart,
            messages,
            replyCharacters: 2000,
            rolledOverAfterMessageId: id("n3"),
          })
            .filter(({ parts }) =>
              parts.some(({ type }) => type === "tool-bash"),
            )
            .map((entry) => entry.id);

        expect(steps(true)).toEqual(["m7"]);
        expect(steps(false)).toEqual([]);
      });

      it("leaves the window of a boundary drawn before runs were dated as it was", () => {
        const drawn = (data: object) => [
          ...news,
          reply("m4", [
            words("Rye again."),
            { data, type: "data-contextRollover" },
          ]),
        ];
        const budget = { carriedReplyCharacters: 2000 };
        // The newest user message, sent whole with its notes, starts the run.
        expect(window(drawn(budget))).toEqual([
          "m1: tell me of price changes",
          "m3: Rye went up.",
          "m4: Rye again.",
        ]);
        const later = (data: object) => [
          ...news,
          message("m4", "user", "thanks"),
          reply("m5", [
            words("Any time."),
            { data, type: "data-contextRollover" },
          ]),
        ];
        expect(window(later(budget))).not.toContain("m2: run");
        expect(window(later({ ...budget, datesRuns: true }))).toContain(
          "m2: run",
        );
      });
    });

    it("takes a tenth of a small window and none of an unknown one", () => {
      expect(
        [8000, 200_000, undefined].map((usable) =>
          carriedReplyCharacters(usable),
        ),
      ).toEqual([3200, 20_000, 0]);
    });
  });

  describe("a cut right after a step's results", () => {
    const call = (callId: string, state: string) => ({
      input: { command: `run ${callId}` },
      state,
      toolCallId: callId,
      type: "tool-bash",
      ...(state === "output-available" && { output: `ran ${callId}` }),
    });
    const step = (parts: object[]) =>
      ({
        id: id("a2"),
        metadata: { modelId: "m", usage: { inputTokens: 89_000 } },
        parts,
        role: "assistant",
      }) as unknown as SessionMessage.WithParts;
    const rollAfter = (boundary: SessionMessage.WithParts) =>
      applyContextRollover({
        messages: [message("u1", "user"), message("a1", "assistant"), boundary],
        rolledOverAfterMessageId: id("a2"),
      });

    // Measured on Haiku 5.5: a summarized rollover is drawn while the request
    // reading the newest results is built, and with the step dropped the
    // next window read the page again before it edited anything.
    it("carries the last step whole, its calls with their results", () => {
      const rolled = rollAfter(
        step([
          { type: "step-start" },
          call("c1", "output-available"),
          { type: "step-start" },
          { text: "Filling row 12.", type: "text" },
          call("c2", "output-available"),
          call("c3", "input-available"),
          { data: {}, type: "data-contextRollover" },
        ]),
      );

      expect(ids(rolled)).toEqual(["u1", "a2"]);
      expect(rolled[1]?.parts).toMatchInlineSnapshot(`
        [
          {
            "text": "Filling row 12.",
            "type": "text",
          },
          {
            "input": {
              "command": "run c2",
            },
            "output": "ran c2",
            "state": "output-available",
            "toolCallId": "c2",
            "type": "tool-bash",
          },
          {
            "data": {},
            "type": "data-contextRollover",
          },
        ]
      `);
    });

    // The step's usage measured the request at the cut; read as the new
    // window's occupancy it would roll the session over again at once.
    it("leaves out the usage the step was measured at", () => {
      const rolled = rollAfter(step([call("c1", "output-available")]));

      expect(rolled[1]?.metadata).toEqual({ modelId: "m" });
    });

    // Its words go with it, so they are not said twice.
    it("carries a step's words once when replies are carried too", () => {
      const rolled = applyContextRollover({
        messages: [
          message("a0", "user"),
          step([
            { metadata: { sentBy: "p1" }, text: "Sent.", type: "text" },
            call("c1", "output-available"),
          ]),
        ],
        replyCharacters: 1000,
        rolledOverAfterMessageId: id("a2"),
      });

      expect(ids(rolled)).toEqual(["a0", "a2"]);
      expect(rolled[1]?.parts).toHaveLength(2);
    });

    it("carries nothing for a step with no finished call", () => {
      expect(
        ids(
          rollAfter(
            step([
              { text: "Done.", type: "text" },
              call("c1", "input-available"),
            ]),
          ),
        ),
      ).toEqual(["u1"]);
    });
  });
});

describe("rolloverWindowDecision", () => {
  it("holds the boundary while the window is the one it was drawn under", () => {
    expect(
      rolloverWindowDecision({
        rolledOverUnderUsableTokens: 4800,
        usable: 4800,
      }),
    ).toEqual({ lifted: false, usableTokens: 4800 });
  });

  it("holds the boundary on a move to an even smaller window", () => {
    expect(
      rolloverWindowDecision({
        rolledOverUnderUsableTokens: 4800,
        usable: 800,
      }),
    ).toEqual({ lifted: false, usableTokens: 800 });
  });

  it("lifts the boundary once the window has room the reset was taken for lack of", () => {
    expect(
      rolloverWindowDecision({
        rolledOverUnderUsableTokens: 4800,
        usable: 800_000,
      }),
    ).toEqual({ lifted: true, usableTokens: 800_000 });
  });

  it("holds a boundary whose window was never recorded", () => {
    // Drawn before the window was kept alongside it, or for a model that never
    // reported one. Either way there is nothing to compare, and a boundary that
    // cannot be judged stands.
    expect(
      rolloverWindowDecision({
        rolledOverUnderUsableTokens: undefined,
        usable: 800_000,
      }),
    ).toEqual({ lifted: false, usableTokens: 800_000 });
  });

  it("decides nothing for a model with no known window", () => {
    expect(
      rolloverWindowDecision({
        rolledOverUnderUsableTokens: 4800,
        usable: undefined,
      }),
    ).toBeUndefined();
  });
});

describe("contextRolloverBoundaryInForce", () => {
  const BOUNDARY = id("a2");
  const WINDOWS = {
    roomy: { lifted: true, usableTokens: 800_000 },
    small: { lifted: false, usableTokens: 4800 },
  };

  it("has nothing to apply in a session that never rolled over", () => {
    expect(
      contextRolloverBoundaryInForce({
        model: "roomy",
        rolledOverAfterMessageId: undefined,
        rolloverWindows: WINDOWS,
      }),
    ).toBeUndefined();
  });

  it("reads the verdict recorded for the model being asked", () => {
    const inForce = (model: string | undefined) =>
      contextRolloverBoundaryInForce({
        model,
        rolledOverAfterMessageId: BOUNDARY,
        rolloverWindows: WINDOWS,
      });
    expect(inForce("roomy")).toBeUndefined();
    expect(inForce("small")).toBe(BOUNDARY);
  });

  it("holds the boundary for a model with no verdict yet", () => {
    expect(
      contextRolloverBoundaryInForce({
        model: "new-model",
        rolledOverAfterMessageId: BOUNDARY,
        rolloverWindows: WINDOWS,
      }),
    ).toBe(BOUNDARY);
    expect(
      contextRolloverBoundaryInForce({
        model: undefined,
        rolledOverAfterMessageId: BOUNDARY,
        rolloverWindows: WINDOWS,
      }),
    ).toBe(BOUNDARY);
  });
});
