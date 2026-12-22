import { describe, expect, it } from "vitest";

import {
  capWait,
  NETWORK_IDLE_GAVE_UP,
  namedWaitGaveUp,
  waitOf,
  waitResult,
} from "./agent-browser-wait";

const capped = (args: string[]) => capWait(args, waitOf(args));

describe("capWait", () => {
  it.each([
    {
      args: ["wait", "--load", "networkidle"],
      expected: ["wait", "--load", "networkidle", "--timeout", "5000"],
    },
    {
      args: ["wait", "-l", "networkidle"],
      expected: ["wait", "-l", "networkidle", "--timeout", "5000"],
    },
    {
      args: ["--json", "wait", "--load", "networkidle"],
      expected: [
        "--json",
        "wait",
        "--load",
        "networkidle",
        "--timeout",
        "5000",
      ],
    },
    {
      args: ["wait", "--text", "Added to Cart"],
      expected: ["wait", "--text", "Added to Cart", "--timeout", "10000"],
    },
    {
      args: ["wait", "-t", "networkidle"],
      expected: ["wait", "-t", "networkidle", "--timeout", "10000"],
    },
    {
      args: ["wait", "--url", "**/wiki/MOSFET"],
      expected: ["wait", "--url", "**/wiki/MOSFET", "--timeout", "10000"],
    },
    {
      args: ["--session", "s1", "wait", "-u", "**/search?q=*"],
      expected: [
        "--session",
        "s1",
        "wait",
        "-u",
        "**/search?q=*",
        "--timeout",
        "10000",
      ],
    },
    {
      args: ["wait", "#results"],
      expected: ["wait", "#results", "--timeout", "10000"],
    },
    {
      args: ["wait", "#spinner", "--state", "hidden"],
      expected: ["wait", "#spinner", "--state", "hidden", "--timeout", "10000"],
    },
    // The agent's own timeout stands, wherever it put it.
    {
      args: ["wait", "--load", "networkidle", "--timeout", "30000"],
      expected: ["wait", "--load", "networkidle", "--timeout", "30000"],
    },
    {
      args: ["wait", "--timeout", "30000", "--text", "Integrations"],
      expected: ["wait", "--timeout", "30000", "--text", "Integrations"],
    },
    {
      args: ["wait", "--url", "**/checkout", "--timeout", "60000"],
      expected: ["wait", "--url", "**/checkout", "--timeout", "60000"],
    },
    {
      args: ["wait", "@e5", "--timeout", "2000"],
      expected: ["wait", "@e5", "--timeout", "2000"],
    },
    // The state is out of the way before the selector is read.
    {
      args: ["wait", "--state", "hidden", "#spinner"],
      expected: ["wait", "--state", "hidden", "#spinner", "--timeout", "10000"],
    },
    // Upstream refuses the first, and does not read the second as a timeout.
    {
      args: ["wait", "#results", "--timeout"],
      expected: ["wait", "#results", "--timeout"],
    },
    {
      args: ["wait", "--text", "Saved", "--timeout=3500"],
      expected: ["wait", "--text", "Saved", "--timeout=3500"],
    },
    // Waits the harness leaves alone.
    {
      args: ["wait", "--fn", "document.body.dataset.ready"],
      expected: ["wait", "--fn", "document.body.dataset.ready"],
    },
    { args: ["wait", "2000"], expected: ["wait", "2000"] },
    { args: ["wait", "--load", "load"], expected: ["wait", "--load", "load"] },
    {
      args: ["wait", "--download", "report.pdf"],
      expected: ["wait", "--download", "report.pdf"],
    },
    { args: ["wait", "--text"], expected: ["wait", "--text"] },
    { args: ["wait"], expected: ["wait"] },
    { args: ["click", "#results"], expected: ["click", "#results"] },
    {
      args: ["diff", "url", "a", "b", "--wait-until", "networkidle"],
      expected: ["diff", "url", "a", "b", "--wait-until", "networkidle"],
    },
  ])("$args", ({ args, expected }) => {
    expect(capped(args)).toEqual(expected);
  });

  // Upstream reads `--url` before `--load`, so this waits for the address.
  it("reads a wait the way upstream does", () => {
    expect(waitOf(["wait", "--load", "networkidle", "--url", "**/a"])).toEqual({
      condition: "**/a",
      kind: "url",
    });
  });
});

describe("namedWaitGaveUp", () => {
  it("names what never came and what to do next", () => {
    expect([
      namedWaitGaveUp({ condition: "Added to Cart", kind: "text" }),
      namedWaitGaveUp({ condition: "**/wiki/MOSFET", kind: "url" }),
      namedWaitGaveUp({
        condition: "#results",
        kind: "selector",
        state: undefined,
      }),
      namedWaitGaveUp({
        condition: "#spinner",
        kind: "selector",
        state: "hidden",
      }),
    ]).toMatchInlineSnapshot(`
      [
        "The text "Added to Cart" did not appear within 10 seconds, so the last step may not have done what you expected. Take a snapshot to see what the page shows now, and check the text you waited for. If the page is only slow, wait again with a longer \`--timeout\`, such as \`--timeout 30000\`.
      ",
        "The page address did not match "**/wiki/MOSFET" within 10 seconds, so the last step may not have done what you expected. Take a snapshot to see what the page shows now, and check the pattern you waited for. If the page is only slow, wait again with a longer \`--timeout\`, such as \`--timeout 30000\`.
      ",
        "Nothing on the page matched "#results" within 10 seconds, so the last step may not have done what you expected. Take a snapshot to see what the page shows now, and check the selector you waited for. If the page is only slow, wait again with a longer \`--timeout\`, such as \`--timeout 30000\`.
      ",
        ""#spinner" did not become hidden within 10 seconds, so the last step may not have done what you expected. Take a snapshot to see what the page shows now, and check the selector you waited for. If the page is only slow, wait again with a longer \`--timeout\`, such as \`--timeout 30000\`.
      ",
      ]
    `);
  });
});

describe("namedWaitGaveUp after the agent's own timeout", () => {
  it.each([
    [
      1000,
      "within 1 second, so",
      "longer `--timeout`, such as `--timeout 30000`.",
    ],
    [30_000, "within 30 seconds, so", "wait again with a longer `--timeout`."],
  ])("fits its words to a %i ms wait", (agentTimeoutMs, waited, advice) => {
    const told = namedWaitGaveUp({
      agentTimeoutMs,
      condition: "Saved",
      kind: "text",
    });
    expect(told).toContain(waited);
    expect(told.trimEnd().endsWith(advice)).toBe(true);
  });
});

describe("waitResult", () => {
  const timedOutAfter = (ms: number) => ({
    exitCode: 1,
    stderr: `✗ Wait timed out after ${ms}ms\n`,
    stdout: "",
  });

  it("turns the capped network-idle timeout into a loaded page with a busy network", () => {
    expect(
      waitResult(
        { kind: "networkidle" },
        {
          exitCode: 1,
          stderr:
            "✗ Timed out after 5000ms waiting for load state 'networkidle'\n",
          stdout: "",
        },
      ),
    ).toEqual({ exitCode: 0, stderr: "", stdout: NETWORK_IDLE_GAVE_UP });
  });

  it.each([
    // Another budget than the cap, or another state.
    "✗ Timed out after 25000ms waiting for load state 'networkidle'\n",
    "✗ Timed out after 5000ms waiting for load state 'load'\n",
    // What upstream prints for any other error that mentions a timeout.
    "✗ Operation timed out. The page may still be loading or the element may not exist.\n",
    "✗ CDP connection failed: Timeout connecting to CDP at 127.0.0.1:9222\n",
    "Auto-launch failed: Timeout waiting for DevToolsActivePort\n",
    "✗ CDP error (Page.navigate): CDP command timed out: Page.navigate\n",
  ])("passes another timeout through: %s", (stderr) => {
    const result = { exitCode: 1, stderr, stdout: "" };
    expect(waitResult({ kind: "networkidle" }, result)).toBe(result);
    expect(
      waitResult(
        { condition: "#a", kind: "selector", state: undefined },
        result,
      ),
    ).toBe(result);
  });

  it("keeps a named wait's timeout a failure and says what to do next", () => {
    const wait = { condition: "Added to Cart", kind: "text" as const };
    expect(
      waitResult(wait, {
        exitCode: 1,
        stderr: "✗ Wait timed out after 10000ms\n",
        stdout: "",
      }),
    ).toEqual({ exitCode: 1, stderr: namedWaitGaveUp(wait), stdout: "" });
  });

  it.each([
    {
      args: ["wait", "--text", "Added to Cart", "--timeout", "3500"],
      gaveUp: 'The text "Added to Cart" did not appear within 3.5 seconds, so',
    },
    {
      args: ["wait", "--url", "**/checkout", "--timeout", "3500"],
      gaveUp:
        'The page address did not match "**/checkout" within 3.5 seconds, so',
    },
    {
      args: ["wait", "--timeout", "3500", "#results"],
      gaveUp: 'Nothing on the page matched "#results" within 3.5 seconds, so',
    },
    {
      args: ["wait", "#spinner", "--timeout", "3500", "--state", "hidden"],
      gaveUp: '"#spinner" did not become hidden within 3.5 seconds, so',
    },
  ])("explains a timeout the agent named: $args", ({ args, gaveUp }) => {
    const wait = waitOf(args);
    expect(capWait(args, wait)).toEqual(args);
    const result = wait && waitResult(wait, timedOutAfter(3500));
    expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    expect(result?.stderr.startsWith(gaveUp)).toBe(true);
  });

  it.each([
    ["wait", "--load", "networkidle", "--timeout", "3500"],
    ["wait", "--fn", "document.body.dataset.ready", "--timeout", "3500"],
    ["wait", "--download", "report.pdf", "--timeout", "3500"],
    ["wait", "2000", "--timeout", "3500"],
  ])("leaves the timeout of %s %s %s %s %s to upstream", (...args) => {
    expect(waitOf(args)).toBeUndefined();
  });

  it("passes a named wait's timeout through when it names another timeout", () => {
    const result = {
      exitCode: 1,
      stderr: "✗ Wait timed out after 25000ms\n",
      stdout: "",
    };
    expect(waitResult({ condition: "Added", kind: "text" }, result)).toBe(
      result,
    );
  });

  it.each([
    { exitCode: 0, stderr: "", stdout: "✓ Done\n" },
    { exitCode: 1, stderr: "✗ Browser not launched\n", stdout: "" },
  ])("passes $stdout$stderr through", (result) => {
    expect(waitResult({ kind: "networkidle" }, result)).toBe(result);
    expect(
      waitResult(
        { condition: "#a", kind: "selector", state: undefined },
        result,
      ),
    ).toBe(result);
  });
});
