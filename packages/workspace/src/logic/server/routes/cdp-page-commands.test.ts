import { withResolvers } from "radashi";
import { describe, expect, it, vi } from "vitest";

import {
  noAgentsAtPage,
  sendNoting,
  takeWhatIsLeft,
} from "./cdp-page-commands";

const FRAME = "frame-session";

/** A page with `attached` agents, and what puts it back each time one of their commands settles. */
function page({ attached = 1 } = {}) {
  const agents = { ...noAgentsAtPage(), attached };
  const undone: unknown[] = [];
  const putBack = () => {
    undone.push(
      ...takeWhatIsLeft(agents).map(({ frameSession, method, params }) =>
        frameSession === undefined
          ? [method, params]
          : [method, params, frameSession],
      ),
    );
  };
  return {
    leaves: () => {
      agents.attached -= 1;
      putBack();
    },
    send: (
      method: string,
      params: unknown,
      {
        answer = Promise.resolve({}),
        frameSession,
      }: { answer?: Promise<unknown>; frameSession?: string } = {},
    ) =>
      sendNoting(
        agents,
        { frameSession, method, params },
        { send: () => answer, settled: putBack },
      ),
    undone,
  };
}

const script = (identifier: string) => ({
  answer: Promise.resolve({ identifier }),
});

describe("what agents leave on a page", () => {
  it("is put back as the last agent leaves, a frame's before the page's, and only what is still there", async () => {
    const { leaves, send, undone } = page({ attached: 2 });
    await send("Target.setAutoAttach", { autoAttach: true });
    await send("Page.addScriptToEvaluateOnNewDocument", {}, script("a"));
    await send("Page.addScriptToEvaluateOnNewDocument", {}, script("b"));
    await send("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: "a",
    });
    await send("Runtime.addBinding", { name: "kept" });
    await send("Runtime.addBinding", { name: "removed" });
    await send("Runtime.removeBinding", { name: "removed" });
    await send("Tracing.start", {});
    await send("Tracing.end", {});
    await send("Runtime.evaluate", { expression: "document.title" });
    await send("Fetch.enable", {}, { frameSession: FRAME });

    leaves();
    expect(undone).toEqual([]);

    leaves();
    expect(undone).toMatchInlineSnapshot(`
      [
        [
          "Fetch.disable",
          {},
          "frame-session",
        ],
        [
          "Page.removeScriptToEvaluateOnNewDocument",
          {
            "identifier": "b",
          },
        ],
        [
          "Runtime.removeBinding",
          {
            "name": "kept",
          },
        ],
        [
          "Target.setAutoAttach",
          {
            "autoAttach": false,
            "flatten": true,
            "waitForDebuggerOnStart": false,
          },
        ],
      ]
    `);

    undone.length = 0;
    await send("Runtime.evaluate", { expression: "document.title" });
    expect(undone).toEqual([]);
  });

  it("is put back where the page refused the command, which may have taken effect", async () => {
    const { leaves, send, undone } = page();
    await expect(
      send(
        "Emulation.setScriptExecutionDisabled",
        { value: true },
        { answer: Promise.reject(new Error("CDP command timed out")) },
      ),
    ).rejects.toThrow("timed out");

    leaves();

    expect(undone).toEqual([
      ["Emulation.setScriptExecutionDisabled", { value: false }],
    ]);
  });

  it.each([
    {
      answer: { identifier: "late" },
      asLeft: [],
      method: "Page.addScriptToEvaluateOnNewDocument",
      onAnswer: [
        ["Page.removeScriptToEvaluateOnNewDocument", { identifier: "late" }],
      ],
      params: { source: "1" },
    },
    // Undone as its agent leaves, and again once the page has it.
    {
      answer: {},
      asLeft: [["Fetch.disable", {}]],
      method: "Fetch.enable",
      onAnswer: [["Fetch.disable", {}]],
      params: {},
    },
    {
      answer: new Error("CDP command timed out"),
      asLeft: [["Fetch.disable", {}]],
      method: "Fetch.enable",
      onAnswer: [["Fetch.disable", {}]],
      params: {},
    },
  ])(
    "is put back as $method settles after its agent left",
    async ({ answer, asLeft, method, onAnswer, params }) => {
      const { leaves, send, undone } = page();
      const answered = withResolvers<unknown>();
      const sent = send(method, params, { answer: answered.promise }).catch(
        vi.fn(),
      );

      leaves();
      expect(undone).toEqual(asLeft);
      undone.length = 0;

      if (answer instanceof Error) {
        answered.reject(answer);
      } else {
        answered.resolve(answer);
      }
      await sent;
      expect(undone).toEqual(onAnswer);
    },
  );
});
