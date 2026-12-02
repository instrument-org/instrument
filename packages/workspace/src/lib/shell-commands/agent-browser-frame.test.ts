import { runInThisContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  frameWait,
  frameWaitResult,
  noteFrameCommand,
  noteFrameLeft,
} from "./agent-browser-frame";

let sessions = 0;
/** A session of its own per test, since the frame state is the module's. */
const newSession = () => `session-${++sessions}`;

/** A session with a frame selected. */
function inFrame() {
  const session = newSession();
  noteFrameCommand(session, ["frame", "@e18"], 0);
  return session;
}

/** The script an invocation's `eval` runs. */
function scriptOf(args: string[]) {
  const script = args.at(-1);
  if (args.at(-2) !== "eval" || script === undefined) {
    throw new Error(`not an eval: ${JSON.stringify(args)}`);
  }
  return script;
}

describe("noteFrameCommand", () => {
  it("leaves waits alone until a frame is selected", () => {
    const session = newSession();
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeUndefined();
    noteFrameCommand(session, ["frame", "#chat"], 0);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeDefined();
  });

  it("selects nothing with a frame command that failed", () => {
    const session = newSession();
    noteFrameCommand(session, ["frame", "@e99"], 1);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeUndefined();
  });

  it.each([
    [["frame", "main"]],
    [["open", "https://example.com"]],
    [["goto", "https://example.com"]],
    [["navigate", "https://example.com"]],
    [["reload"]],
    [["tab", "new"]],
    [["tab", "t2"]],
    [["tab", "close"]],
    [["tab", "--", "new"]],
    [["window", "new"]],
    [["click", "@e3", "--new-tab"]],
    [["close"]],
    [["--json", "open", "https://example.com"]],
  ])("returns to the top document after %j", (args) => {
    const session = inFrame();
    noteFrameCommand(session, args, 0);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeUndefined();
  });

  it.each([
    [["snapshot", "-i"]],
    [["eval", "location.href"]],
    [["click", "@e3"]],
    [["back"]],
    [["tab", "list"]],
    [["tab"]],
    [["tab", "keep", "live"]],
    [["wait", "--text", "Hi"]],
  ])("keeps the frame after %j", (args) => {
    const session = inFrame();
    noteFrameCommand(session, args, 0);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeDefined();
  });

  it("keeps the frame after a command that returns to the top fails", () => {
    const session = inFrame();
    noteFrameCommand(session, ["tab", "t9"], 1);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeDefined();
  });

  it("keeps each session's frame its own", () => {
    const framed = inFrame();
    const other = newSession();
    expect(frameWait(other, ["wait", "--fn", "true"])).toBeUndefined();
    noteFrameCommand(other, ["frame", "main"], 0);
    expect(frameWait(framed, ["wait", "--fn", "true"])).toBeDefined();
  });

  it("returns to the top document when the session's tab was closed for it", () => {
    const session = inFrame();
    noteFrameLeft(session);
    expect(frameWait(session, ["wait", "--fn", "true"])).toBeUndefined();
  });
});

describe("frameWait", () => {
  it("runs `wait --fn` as an eval with upstream's default timeout", () => {
    const wait = frameWait(inFrame(), [
      "wait",
      "--fn",
      "document.querySelectorAll('[role=log] li').length > 2",
    ]);
    expect(wait?.kind).toBe("fn");
    expect(wait?.timeoutMs).toBe(25_000);
    expect(wait?.args.at(-1)).toMatchInlineSnapshot(`
      "((check) => (async () => {
        const deadline = Date.now() + 25000;
        for (;;) {
          try {
            const value = await check();
            if (value) return value;
          } catch {}
          if (Date.now() >= deadline) throw new Error("Wait timed out after 25000ms");
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      })())(() => (
      document.querySelectorAll('[role=log] li').length > 2
      ))"
    `);
  });

  it.each([
    {
      args: ["wait", "--text", "Agent joined", "--timeout", "10000"],
      kind: "text",
      timeoutMs: 10_000,
    },
    {
      args: ["wait", "-t", "Agent joined", "--timeout", "10000"],
      kind: "text",
      timeoutMs: 10_000,
    },
    {
      args: ["wait", "--timeout", "40000", "-f", "window.ready"],
      kind: "fn",
      timeoutMs: 40_000,
    },
    // Upstream reads `--fn` ahead of `--text`.
    {
      args: ["wait", "--text", "Hi", "--fn", "window.ready"],
      kind: "fn",
      timeoutMs: 25_000,
    },
  ])("reads $args", ({ args, kind, timeoutMs }) => {
    const wait = frameWait(inFrame(), args);
    expect(wait?.kind).toBe(kind);
    expect(wait?.timeoutMs).toBe(timeoutMs);
  });

  it("keeps the global flags and drops the wait's own words", () => {
    const wait = frameWait(inFrame(), [
      "--session",
      "s1",
      "--json",
      "wait",
      "--text",
      "Hi",
      "--timeout",
      "10000",
    ]);
    expect(wait?.args.slice(0, -1)).toEqual([
      "--session",
      "s1",
      "--json",
      "eval",
    ]);
    expect(wait?.json).toBe(true);
    expect(wait?.args.at(-1)).toContain(
      `(document.body.innerText || '').includes("Hi")`,
    );
  });

  it.each([
    [["wait", "#log"]],
    [["wait", "@e5", "--timeout", "2000"]],
    [["wait", "--url", "**/chat", "--fn", "true"]],
    [["wait", "--load", "networkidle"]],
    [["wait", "2000"]],
    [["wait", "--fn"]],
    [["wait", "--text"]],
    [["wait", "--fn", "true", "--timeout", "soon"]],
    [["wait", "--fn", "true", "--state", "hidden"]],
    [["eval", "1"]],
  ])("leaves %j to upstream", (args) => {
    expect(frameWait(inFrame(), args)).toBeUndefined();
  });
});

describe("the polling script", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Run in the global scope, as a page runs it.
  const run = (script: string): Promise<unknown> =>
    runInThisContext(script) as Promise<unknown>;

  it("resolves with the expression's value once it holds", async () => {
    vi.useFakeTimers();
    const page = { count: 0 };
    vi.stubGlobal("page", page);
    const answer = run(
      scriptOf(
        frameWait(inFrame(), ["wait", "--fn", "page.count >= 2 && page.count"])
          ?.args ?? [],
      ),
    );
    await vi.advanceTimersByTimeAsync(250);
    page.count = 2;
    await vi.advanceTimersByTimeAsync(100);
    await expect(answer).resolves.toBe(2);
  });

  it("waits through a check that throws, and for text in the frame's body", async () => {
    vi.useFakeTimers();
    const document: { body: null | { innerText: string } } = { body: null };
    vi.stubGlobal("document", document);
    const answer = run(
      scriptOf(
        frameWait(inFrame(), [
          "wait",
          "--text",
          'Say "hi"',
          "--timeout",
          "10000",
        ])?.args ?? [],
      ),
    );
    await vi.advanceTimersByTimeAsync(300);
    document.body = { innerText: 'Agent: Say "hi" to start' };
    await vi.advanceTimersByTimeAsync(100);
    await expect(answer).resolves.toBe(true);
  });

  it("fails at the timeout in upstream's words", async () => {
    vi.useFakeTimers();
    const answer = run(
      scriptOf(
        frameWait(inFrame(), ["wait", "--fn", "false", "--timeout", "1000"])
          ?.args ?? [],
      ),
    );
    await Promise.all([
      expect(answer).rejects.toThrow("Wait timed out after 1000ms"),
      vi.advanceTimersByTimeAsync(1200),
    ]);
  });

  it("ends an expression's trailing comment at its own line", async () => {
    const answer = run(
      scriptOf(
        frameWait(inFrame(), ["wait", "--fn", "42 // the answer"])?.args ?? [],
      ),
    );
    await expect(answer).resolves.toBe(42);
  });
});

describe("frameWaitResult", () => {
  const textWait = (json = false) => {
    const wait = frameWait(inFrame(), [
      ...(json ? ["--json"] : []),
      "wait",
      "--text",
      "Hi",
      "--timeout",
      "10000",
    ]);
    if (!wait) {
      throw new Error("no frame wait");
    }
    return wait;
  };

  it("prints found text as the wait does", () => {
    expect(
      frameWaitResult(textWait(), {
        exitCode: 0,
        stderr: "",
        stdout: "true\n",
      }),
    ).toEqual({ exitCode: 0, stderr: "", stdout: "✓ Done\n" });
  });

  it("prints a function's value as the wait does", () => {
    const wait = frameWait(inFrame(), ["wait", "--fn", "window.count"]);
    const result = { exitCode: 0, stderr: "", stdout: "3\n" };
    expect(wait && frameWaitResult(wait, result)).toBe(result);
  });

  it("fails at the timeout in the wait's words", () => {
    expect(
      frameWaitResult(textWait(), {
        exitCode: 1,
        stderr:
          "✗ Evaluation error: Error: Wait timed out after 10000ms\n    at <anonymous>:8:41\n",
        stdout: "",
      }),
    ).toEqual({
      exitCode: 1,
      stderr: "✗ Wait timed out after 10000ms\n",
      stdout: "",
    });
  });

  it.each([
    {
      exitCode: 1,
      stderr: "✗ Could not locate the selected frame\n",
      stdout: "",
    },
    {
      exitCode: 1,
      stderr: "✗ Evaluation error: Error: Wait timed out after 25000ms\n",
      stdout: "",
    },
  ])("passes another failure through: $stderr", (result) => {
    expect(frameWaitResult(textWait(), result)).toBe(result);
  });

  it("leaves --json output as eval prints it", () => {
    const result = {
      exitCode: 0,
      stderr: "",
      stdout: '{"success":true,"data":{"result":true}}\n',
    };
    expect(frameWaitResult(textWait(true), result)).toBe(result);
  });
});
