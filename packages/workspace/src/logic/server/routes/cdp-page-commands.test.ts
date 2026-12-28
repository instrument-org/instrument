import { withResolvers } from "radashi";
import { describe, expect, it, vi } from "vitest";

import {
  noAgentsAtPage,
  sendNoting,
  takeWhatIsLeft,
} from "./cdp-page-commands";

const FRAME = "frame-session";

/** A page agents attach to, and what puts it back as one leaves or a command of one that left settles. */
function page() {
  const agents = noAgentsAtPage();
  const undone: unknown[] = [];
  const agent = (attachment: string) => {
    const putBack = () => {
      undone.push(
        ...takeWhatIsLeft(agents, attachment).map(
          ({ frameSession, method, params }) =>
            frameSession === undefined
              ? [method, params]
              : [method, params, frameSession],
        ),
      );
    };
    agents.attached.add(attachment);
    return {
      leaves: () => {
        agents.attached.delete(attachment);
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
          attachment,
          { frameSession, method, params },
          { send: () => answer, settled: putBack },
        ),
    };
  };
  return { agent, undone };
}

const script = (identifier: string) => ({
  answer: Promise.resolve({ identifier }),
});

describe("what agents leave on a page", () => {
  it("is put back as the agent leaves, a frame's before the page's, and only what is still there", async () => {
    const { agent, undone } = page();
    const { leaves, send } = agent("one");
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
    const { agent, undone } = page();
    const { leaves, send } = agent("one");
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
      const { agent, undone } = page();
      const { leaves, send } = agent("one");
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

  it("is put back as each agent leaves, but for what another still there has set", async () => {
    const { agent, undone } = page();
    const chat = agent("chat");
    const task = agent("task");
    await chat.send("Target.setAutoAttach", { autoAttach: true });
    // Still on its way to the page as the task leaves.
    void chat.send(
      "Runtime.addBinding",
      { name: "both" },
      { answer: withResolvers<unknown>().promise },
    );
    await chat.send("Accessibility.enable", {}, { frameSession: FRAME });
    await task.send("Target.setAutoAttach", { autoAttach: true });
    await task.send("Runtime.addBinding", { name: "both" });
    await task.send("Runtime.addBinding", { name: "own" });
    await task.send("Page.addScriptToEvaluateOnNewDocument", {}, script("a"));
    // The other's is on a frame, not the page.
    await task.send("Accessibility.enable", {});

    task.leaves();
    expect(undone).toEqual([
      ["Page.removeScriptToEvaluateOnNewDocument", { identifier: "a" }],
      ["Runtime.removeBinding", { name: "own" }],
      ["Accessibility.disable", {}],
    ]);

    undone.length = 0;
    chat.leaves();
    expect(undone).toEqual([
      ["Accessibility.disable", {}, FRAME],
      ["Runtime.removeBinding", { name: "both" }],
      ["Target.setAutoAttach", expect.objectContaining({ autoAttach: false })],
    ]);
  });

  it.each([{ putBackBy: "chat" }, { putBackBy: "task" }])(
    "is put back with the chat still there, whose own of the same the $putBackBy already put back",
    async ({ putBackBy }) => {
      const { agent, undone } = page();
      const chat = agent("chat");
      const task = agent("task");
      const offline = (value: boolean) =>
        [
          "Network.emulateNetworkConditions",
          {
            downloadThroughput: -1,
            latency: 0,
            offline: value,
            uploadThroughput: -1,
          },
        ] as const;
      await chat.send(...offline(true));
      await chat.send("Fetch.enable", {});
      const by = putBackBy === "chat" ? chat : task;
      await by.send(...offline(false));
      await by.send("Fetch.disable", {});
      await task.send(...offline(true));
      await task.send("Fetch.enable", {});

      task.leaves();
      expect(undone).toEqual([offline(false), ["Fetch.disable", {}]]);
    },
  );

  it("ends a trace with the agent that started it, whoever else asked for one", async () => {
    const { agent, undone } = page();
    const tracing = agent("tracing");
    const refused = agent("refused");
    await tracing.send("Tracing.start", {});
    const answer = Promise.reject(
      new Error("Tracing has already been started"),
    );
    await refused.send("Tracing.start", {}, { answer }).catch(vi.fn());

    tracing.leaves();
    expect(undone).toEqual([["Tracing.end", {}]]);
    undone.length = 0;
    refused.leaves();
    expect(undone).toEqual([]);
  });
});
