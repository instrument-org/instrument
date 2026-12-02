import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import {
  applyContextRollover,
  contextRolloverBoundaryInForce,
  rolloverWindowDecision,
  contextRolloverWouldReclaim,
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
    parts: [{ text, type: "text" }],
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
