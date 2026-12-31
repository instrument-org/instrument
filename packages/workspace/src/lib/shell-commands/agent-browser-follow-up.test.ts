import { Script } from "node:vm";
import { describe, expect, it, vi } from "vitest";

import {
  activeTab,
  BrowserFollowUp,
  changesWhatPageShows,
  failureLine,
  LIVE_REGION_SETTLE_MS,
  liveRegions,
  liveRegionText,
  FOLLOW_UP_SNAPSHOT,
  pageAfterSnapshot,
  pageAfterText,
  pageEffect,
  placesTab,
  readsLiveRegionsFirst,
  savedScreenshotPath,
  showsPageText,
  tabPlaceText,
} from "./agent-browser-follow-up";

const FULL = {
  kind: "full" as const,
  text: [
    '- heading "Form" [level=1, ref=e1]',
    '- button "Add" [ref=e2]',
    '- button "Remove me" [ref=e3]',
    '- link "Next page" [ref=e4]',
    '- checkbox "Agree" [checked=false, ref=e5]',
  ].join("\n"),
};
const UNCHANGED = { kind: "unchanged" as const };
const DELTA = {
  added: ['- button "Confirm" [ref=e23]'],
  addedRefs: ["@e23"],
  kind: "delta" as const,
  removedRefs: ["@e3"],
  renamed: [],
};

describe("pageEffect", () => {
  it.each([
    { args: ["open", "https://example.com"], effect: "changes" },
    { args: ["--headed", "open", "https://example.com"], effect: "changes" },
    { args: ["back"], effect: "changes" },
    { args: ["click", "@e3"], effect: "changes" },
    { args: ["press", "Enter"], effect: "changes" },
    { args: ["check", "@e5"], effect: "changes" },
    {
      args: ["find", "role", "button", "click", "--name", "Save"],
      effect: "changes",
    },
    { args: ["find", "label", "Email", "fill", "a@b.c"], effect: "none" },
    { args: ["tab", "new", "https://example.com"], effect: "changes" },
    { args: ["tab", "2"], effect: "changes" },
    { args: ["tab", "close"], effect: "leaves" },
    { args: ["tab", "list"], effect: "none" },
    { args: ["dialog", "accept"], effect: "changes" },
    { args: ["fill", "@e2", "text"], effect: "none" },
    { args: ["wait", "--url", "**/done"], effect: "none" },
    { args: ["get", "url"], effect: "none" },
    { args: ["get", "title"], effect: "none" },
    { args: ["get", "text", "body"], effect: "reads" },
    { args: ["snapshot", "-i", "--urls"], effect: "reads" },
    { args: ["screenshot"], effect: "reads" },
    { args: ["eval", "document.title"], effect: "reads" },
    { args: ["read"], effect: "reads" },
    { args: [], effect: "none" },
  ])("$args -> $effect", ({ args, effect }) => {
    expect(pageEffect(args)).toBe(effect);
  });
});

describe("changesWhatPageShows", () => {
  it.each([
    { args: ["--headed", "open", "https://example.com"], changes: true },
    { args: ["fill", "@e2", "text"], changes: true },
    { args: ["snapshot", "-i"], changes: false },
    { args: ["tab", "new", "https://example.com"], changes: true },
    { args: ["tab", "t2"], changes: false },
    { args: ["dialog", "accept"], changes: true },
    { args: ["dialog", "status"], changes: false },
    { args: ["find", "label", "Email", "fill", "a@b.c"], changes: true },
    { args: ["find", "role", "button"], changes: false },
    { args: [], changes: false },
  ])("$args -> $changes", ({ args, changes }) => {
    expect(changesWhatPageShows(args)).toBe(changes);
  });
});

describe("BrowserFollowUp", () => {
  const signal = new AbortController().signal;

  function run(steps: { args: string[]; exitCode?: number }[]) {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() => Promise.resolve({ snapshot: FULL }));
    for (const { args, exitCode = 0 } of steps) {
      followUp.note({ args, exitCode, read, startedAt: 0 });
    }
    return { followUp, read };
  }

  it("snapshots after a chain that ends in a change", async () => {
    const { followUp, read } = run([
      { args: ["click", "@e1"] },
      { args: ["wait", "--load", "load"] },
      { args: ["get", "url"] },
    ]);
    expect(await followUp.take(signal, "")).toMatchObject({
      after: "click",
      kind: "full",
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      name: "a read of the page's text after the change",
      steps: [{ args: ["open", "x.html"] }, { args: ["get", "text", "body"] }],
    },
    {
      name: "a change that failed",
      steps: [{ args: ["click", "@e9"], exitCode: 1 }],
    },
    { name: "no change at all", steps: [{ args: ["get", "url"] }] },
    {
      name: "a tab close, a click before it included",
      steps: [{ args: ["click", "@e1"] }, { args: ["tab", "close", "tab_a"] }],
    },
  ])("attaches nothing after $name", async ({ steps }) => {
    const { followUp, read } = run(steps);
    expect(await followUp.take(signal, "")).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    {
      after: "click",
      name: "a click after a tab close",
      steps: [{ args: ["tab", "close"] }, { args: ["click", "@e2"] }],
    },
    {
      after: "open",
      name: "a change before a tab close that failed",
      steps: [
        { args: ["open", "x.html"] },
        { args: ["tab", "close", "tab_a"], exitCode: 1 },
      ],
    },
  ])("snapshots after $name", async ({ after, steps }) => {
    const { followUp } = run(steps);
    expect((await followUp.take(signal, ""))?.after).toBe(after);
  });

  it("names the last change, not the first", async () => {
    const { followUp } = run([
      { args: ["open", "x.html"] },
      { args: ["get", "text", "body"] },
      { args: ["click", "@e2"] },
    ]);
    expect((await followUp.take(signal, ""))?.after).toBe("click");
  });

  it("reads the page's messages from the first change since it was last read", async () => {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() => Promise.resolve({ snapshot: FULL }));
    followUp.note({ args: ["click", "@e1"], exitCode: 0, read, startedAt: 10 });
    followUp.note({
      args: ["get", "text", "body"],
      exitCode: 0,
      read,
      startedAt: 20,
    });
    followUp.note({ args: ["click", "@e2"], exitCode: 0, read, startedAt: 30 });
    followUp.note({ args: ["click", "@e3"], exitCode: 0, read, startedAt: 40 });
    await followUp.take(signal, "");
    expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
      messages: { settleMs: LIVE_REGION_SETTLE_MS, since: 30 },
      snapshot: true,
    });
  });

  it.each([
    { name: "`open`", args: ["open", "https://example.com"] },
    { name: "`back`", args: ["back"] },
    { name: "`reload`", args: ["reload"] },
    { name: "a tab switch", args: ["tab", "2"] },
  ])("reads no messages after $name", async ({ args }) => {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() => Promise.resolve({ snapshot: FULL }));
    followUp.note({ args: ["click", "@e1"], exitCode: 0, read, startedAt: 1 });
    followUp.note({ args, exitCode: 0, read, startedAt: 5 });
    expect(await followUp.take(signal, "")).toMatchObject({ kind: "full" });
    expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
      snapshot: true,
    });
  });

  it("passes the document read before the action to the reading after it", async () => {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() => Promise.resolve({ snapshot: FULL }));
    const before = { loadedAt: 3, url: "http://x/contacts" };
    followUp.note({
      args: ["click", "@e1"],
      before,
      exitCode: 0,
      read,
      startedAt: 10,
    });
    followUp.note({
      args: ["click", "@e2"],
      before,
      exitCode: 0,
      read,
      startedAt: 20,
    });
    await followUp.take(signal, "");
    expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
      messages: { before, settleMs: LIVE_REGION_SETTLE_MS, since: 10 },
      snapshot: true,
    });
  });

  it.each([
    {
      name: "loaded after the earlier click began",
      second: { loadedAt: 12, url: "http://x/contacts/3" },
    },
    {
      name: "at another address",
      second: { loadedAt: 3, url: "http://x/contacts/3" },
    },
  ])(
    "reads from the later click when the earlier one left a document $name",
    async ({ second }) => {
      const followUp = new BrowserFollowUp();
      const read = vi.fn(() => Promise.resolve({ snapshot: FULL }));
      followUp.note({
        args: ["click", "@e1"],
        before: { loadedAt: 3, url: "http://x/contacts" },
        exitCode: 0,
        read,
        startedAt: 10,
      });
      followUp.note({
        args: ["click", "@e2"],
        before: second,
        exitCode: 0,
        read,
        startedAt: 20,
      });
      await followUp.take(signal, "");
      expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
        messages: {
          before: second,
          settleMs: LIVE_REGION_SETTLE_MS,
          since: 20,
        },
        snapshot: true,
      });
    },
  );

  it("reads only the page's messages after a call that read the controls itself", async () => {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() =>
      Promise.resolve({ said: "Saved Ada as contact #1." }),
    );
    followUp.note({ args: ["click", "@e11"], exitCode: 0, read, startedAt: 7 });
    followUp.note({ args: ["get", "url"], exitCode: 0, read, startedAt: 8 });
    followUp.note({
      args: ["snapshot", "-i"],
      exitCode: 0,
      read,
      startedAt: 9,
    });
    expect(await followUp.take(signal, "")).toEqual({
      after: "click",
      kind: "messages",
      said: "Saved Ada as contact #1.",
      text: "",
    });
    expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
      messages: { settleMs: LIVE_REGION_SETTLE_MS, since: 7 },
      snapshot: false,
    });
  });

  it("passes on a message that a read of the page's text left out of the output", async () => {
    const followUp = new BrowserFollowUp();
    const read = vi.fn(() => Promise.resolve({ said: "You are booked." }));
    followUp.note({ args: ["click", "@e42"], exitCode: 0, read, startedAt: 7 });
    followUp.note({
      args: ["get", "text", "body"],
      exitCode: 0,
      read,
      startedAt: 8,
    });
    expect(await followUp.take(signal, "Reserve a table")).toEqual({
      after: "click",
      cut: true,
      kind: "messages",
      said: "You are booked.",
      text: "",
    });
    expect(read).toHaveBeenCalledWith(expect.any(AbortSignal), {
      messages: {
        settleMs: LIVE_REGION_SETTLE_MS,
        shown: "Reserve a table",
        since: 7,
      },
      snapshot: false,
    });
  });

  it("attaches nothing after a read of the controls when the page said nothing", async () => {
    const { followUp, read } = run([
      { args: ["click", "@e1"] },
      { args: ["snapshot", "-i"] },
    ]);
    expect(await followUp.take(signal, "")).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads nothing after `open` and the model's own read of the controls", async () => {
    const { followUp, read } = run([
      { args: ["open", "x.html"] },
      { args: ["snapshot", "-i"] },
    ]);
    expect(await followUp.take(signal, "")).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("carries the page's messages onto the attachment", async () => {
    const followUp = new BrowserFollowUp();
    followUp.note({
      args: ["click", "@e1"],
      exitCode: 0,
      read: () =>
        Promise.resolve({
          said: "Saved.",
          showing: "3 items",
          snapshot: UNCHANGED,
        }),
      startedAt: 0,
    });
    expect(await followUp.take(signal, "")).toEqual({
      after: "click",
      kind: "unchanged",
      said: "Saved.",
      showing: "3 items",
      text: "",
    });
  });

  it("attaches nothing when the page cannot be read", async () => {
    const followUp = new BrowserFollowUp();
    followUp.note({
      args: ["click", "@e1"],
      exitCode: 0,
      read: () => Promise.reject(new Error("daemon gone")),
      startedAt: 0,
    });
    expect(await followUp.take(signal, "")).toBeUndefined();
  });

  it("reads nothing once the session's last tab closed", async () => {
    const { followUp, read } = run([{ args: ["click", "@e1"] }]);
    followUp.clear();
    expect(await followUp.take(signal, "")).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("placesTab", () => {
  it.each([
    { args: ["open", "https://chatgpt.com"], places: true },
    { args: ["--headed", "goto", "https://example.com"], places: true },
    { args: ["back"], places: true },
    { args: ["tab", "new", "https://example.com"], places: true },
    { args: ["tab", "new"], places: true },
    { args: ["tab", "tab_01ABC"], places: true },
    { args: ["tab", "2"], places: true },
    { args: ["reload"], places: false },
    { args: ["tab"], places: false },
    { args: ["tab", "list"], places: false },
    { args: ["tab", "close", "tab_01ABC"], places: true },
    { args: ["tab", "close"], places: true },
    { args: ["click", "@e1"], places: false },
    { args: ["click", "@e1", "--new-tab"], places: true },
    { args: ["snapshot", "-i"], places: false },
  ])("$args -> $places", ({ args, places }) => {
    expect(placesTab(args)).toBe(places);
  });
});

describe("BrowserFollowUp tab place", () => {
  const signal = new AbortController().signal;
  const read = () => Promise.resolve({ snapshot: FULL });

  it("places the tab the last opening command left up, even after a read", async () => {
    const followUp = new BrowserFollowUp();
    const first = vi.fn(() =>
      Promise.resolve({
        place: "showing on the right side",
        shown: true,
        tab: "tab_a",
      }),
    );
    const second = vi.fn(() =>
      Promise.resolve({
        place: "hidden on your side, the left, behind you",
        shown: false,
        tab: "tab_b",
      }),
    );
    followUp.note({
      args: ["open", "a.com"],
      exitCode: 0,
      place: first,
      read,
      startedAt: 0,
    });
    followUp.note({
      args: ["tab", "new", "b.com"],
      exitCode: 0,
      place: second,
      read,
      startedAt: 0,
    });
    followUp.note({
      args: ["snapshot", "-i"],
      exitCode: 0,
      place: second,
      read,
      startedAt: 0,
    });
    expect(await followUp.takePlace(signal)).toEqual({
      after: "tab new",
      place: "hidden on your side, the left, behind you",
      shown: false,
      tab: "tab_b",
    });
    expect(first).not.toHaveBeenCalled();
    expect(await followUp.takePlace(signal)).toBeUndefined();
  });

  it.each([
    { name: "a failed open", args: ["open", "a.com"], exitCode: 1 },
    { name: "a click", args: ["click", "@e1"], exitCode: 0 },
  ])("places nothing after $name", async ({ args, exitCode }) => {
    const followUp = new BrowserFollowUp();
    const place = vi.fn(() =>
      Promise.resolve({
        place: "showing on the right side",
        shown: true,
        tab: "tab_a",
      }),
    );
    followUp.note({ args, exitCode, place, read, startedAt: 0 });
    expect(await followUp.takePlace(signal)).toBeUndefined();
    expect(place).not.toHaveBeenCalled();
  });

  it("places the tab commands act in after a tab closes", async () => {
    const followUp = new BrowserFollowUp();
    followUp.note({
      args: ["tab", "close", "tab_b"],
      exitCode: 0,
      place: () =>
        Promise.resolve({
          place: "hidden on the right side, beside you, behind example.com",
          shown: false,
          tab: "tab_a",
        }),
      read,
      startedAt: 0,
    });
    const placed = await followUp.takePlace(signal);
    expect(placed?.after).toBe("tab close");
    expect(placed && tabPlaceText(placed)).toMatchInlineSnapshot(
      `"Commands now act in tab tab_a: hidden on the right side, beside you, behind example.com."`,
    );
  });

  it("places nothing when the window does not say", async () => {
    const followUp = new BrowserFollowUp();
    followUp.note({
      args: ["open", "a.com"],
      exitCode: 0,
      place: () => Promise.reject(new Error("no window")),
      read,
      startedAt: 0,
    });
    expect(await followUp.takePlace(signal)).toBeUndefined();
  });

  it("says where the tab stands in the window's words", () => {
    expect(
      [
        { after: "open", place: "showing on the right side, beside you" },
        { after: "open", place: "hidden on your side, the left, behind you" },
        {
          after: "tab",
          place:
            'in the tab group "Research" instrument://group/group:r1, hidden in the group\'s one side, behind example.com',
        },
      ].map((each) => tabPlaceText({ ...each, shown: false, tab: "tab_a" })),
    ).toMatchInlineSnapshot(`
      [
        "Tab tab_a after \`open\`: showing on the right side, beside you.",
        "Tab tab_a after \`open\`: hidden on your side, the left, behind you.",
        "Tab tab_a after \`tab\`: in the tab group "Research" instrument://group/group:r1, hidden in the group's one side, behind example.com.",
      ]
    `);
  });
});

describe("BrowserFollowUp failures", () => {
  it("hands over, once, the failures the output does not show", () => {
    const followUp = new BrowserFollowUp();
    followUp.noteFailure(["click", "@e1"], "Element ref e1 is stale");
    followUp.noteFailure(["get", "text", "@e2"], "Unknown ref: e2");
    expect(followUp.takeFailures("✗ Unknown ref: e2\n")).toEqual({
      failed: [{ command: "click @e1", error: "Element ref e1 is stale" }],
      more: 0,
    });
    expect(followUp.takeFailures("")).toEqual({ failed: [], more: 0 });
  });

  it("names the first few and counts the rest", () => {
    const followUp = new BrowserFollowUp();
    for (let i = 1; i <= 5; i++) {
      followUp.noteFailure(["click", `@e${i}`], `Unknown ref: e${i}`);
    }
    const { failed, more } = followUp.takeFailures("");
    expect(failed.map(({ command }) => command)).toEqual([
      "click @e1",
      "click @e2",
      "click @e3",
    ]);
    expect(more).toBe(2);
  });

  it("cuts a long command and skips a failure that said nothing", () => {
    const followUp = new BrowserFollowUp();
    followUp.noteFailure(["fill", "@e1", "x".repeat(200)], "Element not found");
    followUp.noteFailure(["click", "@e2"], "");
    const { failed } = followUp.takeFailures("");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.command).toMatch(/^fill @e1 x+…$/);
    expect(failed[0]?.command.length).toBe(81);
  });
});

describe("BrowserFollowUp news", () => {
  it("tells a line said again and again once, so it leaves room for the others", () => {
    const followUp = new BrowserFollowUp();
    for (let click = 0; click < 12; click++) {
      followUp.noteNews("A menu stayed closed.\n");
    }
    followUp.noteNews("A tab was closed.\n");
    expect(followUp.takeNews("")).toEqual([
      "A menu stayed closed.",
      "A tab was closed.",
    ]);
  });
});

describe("BrowserFollowUp own snapshots", () => {
  const PRINTED = [
    '- combobox "Size" [expanded=false, ref=e1]: Medium',
    '  - option "Small" [ref=e3]',
    '  - option "Medium" [selected, ref=e4]',
    '  - option "Large" [ref=e5]',
    '  - option "Extra large" [ref=e6]',
    '- button "Add" [ref=e2]',
  ].join("\n");
  const FOLDED = [
    '- combobox "Size" [expanded=false, ref=e1]: Medium',
    '  - 4 options, chosen with `select @e1 <name>`: "Small", "Medium" [selected], "Large", "Extra large"',
    '- button "Add" [ref=e2]',
  ].join("\n");

  it.each([
    { args: ["snapshot", "-i"] },
    { args: ["snapshot", "-i", "-c"] },
    { args: ["snapshot", "-i", "--urls"] },
    { args: ["snapshot", "-i", "-s", "form"] },
  ])("folds $args printed whole, once", ({ args }) => {
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(args, `${PRINTED}\n`);
    const output = `✓ Shop\n${PRINTED}\nlater output\n`;

    expect(followUp.foldOwnSnapshots(output)).toBe(
      `✓ Shop\n${FOLDED}\nlater output\n`,
    );
    expect(followUp.foldOwnSnapshots(output)).toBe(output);
  });

  it.each([
    {
      name: "a filter printed some of its lines",
      output: '- button "Add" [ref=e2]\n',
    },
    {
      name: "a filter numbered its lines",
      output: PRINTED.replaceAll(/^/gm, " 1\t"),
    },
    { name: "it went to a file", output: "" },
    { name: "a count of it was printed", output: "6\n" },
  ])("leaves the output as it is when $name", ({ output }) => {
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(["snapshot", "-i"], `${PRINTED}\n`);

    expect(followUp.foldOwnSnapshots(output)).toBe(output);
  });

  it("folds a snapshot printed back from the file it went to", () => {
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(["snapshot", "-i"], `${PRINTED}\n`);

    expect(followUp.foldOwnSnapshots(`${PRINTED}\n`)).toBe(`${FOLDED}\n`);
  });

  it("folds each printing of a page snapshotted twice", () => {
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(["snapshot", "-i"], `${PRINTED}\n`);
    followUp.noteOwnSnapshot(["snapshot", "-i"], `${PRINTED}\n`);

    expect(followUp.foldOwnSnapshots(`${PRINTED}\n✓ Done\n${PRINTED}\n`)).toBe(
      `${FOLDED}\n✓ Done\n${FOLDED}\n`,
    );
  });

  it.each([
    { args: ["snapshot", "-i", "--json"], name: "one asked for as JSON" },
    {
      args: ["--json", "snapshot", "-i"],
      name: "one asked for as JSON ahead of the command",
    },
    { args: ["get", "text", "body"], name: "another command's output" },
  ])("leaves $name as printed", ({ args }) => {
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(args, `${PRINTED}\n`);

    expect(followUp.foldOwnSnapshots(`${PRINTED}\n`)).toBe(`${PRINTED}\n`);
  });

  it("leaves a snapshot with a line the fold cannot read as printed", () => {
    // Without `-i` the tree has lines of page text, which have no ref.
    const whole = `- form\n  - StaticText "Size "\n${PRINTED}`;
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(["snapshot"], `${whole}\n`);

    expect(followUp.foldOwnSnapshots(`${whole}\n`)).toBe(`${whole}\n`);
  });

  it("keeps a name with a dollar sign as the page has it", () => {
    const printed = PRINTED.replace('"Small"', () => '"$& under $1"');
    const followUp = new BrowserFollowUp();
    followUp.noteOwnSnapshot(["snapshot", "-i"], printed);

    expect(followUp.foldOwnSnapshots(printed)).toContain(
      '"$& under $1", "Medium"',
    );
  });
});

describe("failureLine", () => {
  it.each([
    [
      "the first stderr line, without its mark",
      "\n✗ Unknown ref: e9\nUsage\n",
      "",
      "Unknown ref: e9",
    ],
    [
      "stdout when stderr is empty",
      "",
      "Error: timed out\n",
      "Error: timed out",
    ],
    ["nothing when neither has a line", " \n", "", ""],
  ])("takes %s", (_name, stderr, stdout, line) => {
    expect(failureLine(stderr, stdout)).toBe(line);
  });
});

describe("FOLLOW_UP_SNAPSHOT", () => {
  const read = (snapshot: object) =>
    FOLLOW_UP_SNAPSHOT.answer.parse({ snapshot });

  it("reads a delta's lines from its hunks, and what happened to each ref", () => {
    expect(
      read({
        changes: [
          { op: "add", ref: "@e9" },
          { field: "name", op: "replace", ref: "@e4", value: "Page\u202E 2" },
          { op: "remove", ref: "@e7" },
        ],
        hunks: [
          { added: ["- link \u202E [ref=e4]"], removed: [], startLine: 1 },
          { added: ["- button [ref=e9]"], removed: ["- x"], startLine: 8 },
        ],
        kind: "delta",
        treeChange: { deleteCount: 1, lines: ["- every line"], startLine: 1 },
      }),
    ).toEqual({
      // A character that reorders text shows as its code.
      added: ["- link \\u{202e} [ref=e4]", "- button [ref=e9]"],
      addedRefs: ["@e9"],
      kind: "delta",
      removedRefs: ["@e7"],
      renamed: [{ field: "name", ref: "@e4", value: "Page\\u{202e} 2" }],
    });
  });

  it("reads one changed region where a delta has no hunks", () => {
    expect(
      read({
        changes: [],
        kind: "delta",
        treeChange: {
          deleteCount: 0,
          lines: ["- link [ref=e4]"],
          startLine: 1,
        },
      }),
    ).toMatchObject({ added: ["- link [ref=e4]"] });
  });
});

describe("pageAfterSnapshot", () => {
  it("tells a delta with a long changed region as the controls it changed", () => {
    const parsed = pageAfterSnapshot(
      {
        added: [
          '- link "Page 2" [ref=e4]',
          ...Array.from(
            { length: 300 },
            (_, index) => `- link "Row ${index}" [ref=e${index + 100}]`,
          ),
          '  - button "Save [ref=e100]" [disabled, ref=e90]',
        ],
        addedRefs: ["@e90"],
        kind: "delta",
        removedRefs: ["@e7"],
        renamed: [{ field: "name", ref: "@e4", value: "Page 2" }],
      },
      "click",
    );
    expect(parsed).toMatchObject({ kind: "delta", summarized: true });
    expect(parsed && pageAfterText(parsed)).toMatchInlineSnapshot(`
      "Page after \`click\` (\`agent-browser snapshot -i --delta\`, run for you): much of the page changed since its last snapshot, so below are only the controls added, removed or renamed. A control's state (checked, expanded, its value) is not compared here. Run \`agent-browser snapshot -i\` for the page as it is now, or add \`-s <selector>\` for one region.
      No longer on the page: @e7
      - @e4 name is now "Page 2"
      - button "Save [ref=e100]" [disabled, ref=e90]"
    `);
  });

  it("counts the removed refs past what fits rather than listing them all", () => {
    const removedRefs = Array.from(
      { length: 300 },
      (_, index) => `@e${index + 1}`,
    );
    const text =
      pageAfterSnapshot({ ...DELTA, added: [], removedRefs }, "click")?.text ??
      "";
    expect(text.length).toBeLessThan(600);
    expect(text).toMatch(/, and \d+ more$/);
  });

  it("cuts a long full snapshot and counts what it left out", () => {
    const lines = Array.from(
      { length: 500 },
      (_, index) => `- link "Item ${index}" [ref=e${index + 10}]`,
    );
    const parsed = pageAfterSnapshot(
      { kind: "full", text: lines.join("\n") },
      "open",
    );
    expect(parsed?.omittedLines).toBeGreaterThan(0);
    expect(parsed?.text.length).toBeLessThan(10_000);
  });

  it("folds a closed select's options before it cuts", () => {
    const options = Array.from(
      { length: 400 },
      (_, index) => `  - option "Item ${index}" [ref=e${index + 10}]`,
    );
    const text = [
      '- combobox "Item" [expanded=false, ref=e1]',
      ...options,
      '- button "Add" [ref=e2]',
    ].join("\n");
    const parsed = pageAfterSnapshot({ kind: "full", text }, "open");
    expect(parsed?.omittedLines).toBeUndefined();
    expect(parsed?.text.split("\n").map((line) => line.slice(0, 80)))
      .toMatchInlineSnapshot(`
      [
        "- combobox "Item" [expanded=false, ref=e1]",
        "  - 400 options, chosen with \`select @e1 <name>\`: "Item 0", "Item 1", "Item 2", ",
        "- button "Add" [ref=e2]",
      ]
    `);
  });

  it("attaches nothing for a page with no controls", () => {
    expect(
      pageAfterSnapshot(
        { kind: "full", text: "(no interactive elements)" },
        "click",
      ),
    ).toBeUndefined();
  });
});

describe("readsLiveRegionsFirst", () => {
  it.each([
    { args: ["click", "@e3"], reads: true },
    { args: ["press", "Enter"], reads: true },
    { args: ["check", "@e5"], reads: true },
    {
      args: ["find", "role", "button", "click", "--name", "Save"],
      reads: true,
    },
    { args: ["find", "role", "alert", "text"], reads: false },
    { args: ["open", "https://example.com"], reads: false },
    { args: ["tab", "2"], reads: false },
    { args: ["fill", "@e2", "text"], reads: false },
    { args: [], reads: false },
  ])("$args -> $reads", ({ args, reads }) => {
    expect(readsLiveRegionsFirst(args)).toBe(reads);
  });
});

describe("showsPageText", () => {
  it.each([
    { args: ["snapshot"], shows: true },
    { args: ["snapshot", "-i"], shows: false },
    { args: ["snapshot", "--interactive", "--urls"], shows: false },
    { args: ["get", "text", "body"], shows: true },
    { args: ["get", "value", "@e2"], shows: false },
    { args: ["read"], shows: true },
    { args: ["eval", "document.title"], shows: true },
    { args: ["screenshot"], shows: true },
    { args: ["get", "url"], shows: false },
  ])("$args -> $shows", ({ args, shows }) => {
    expect(showsPageText(args)).toBe(shows);
  });
});

describe("liveRegions", () => {
  it("evaluates the script with when the step began and how long to wait", () => {
    const { args, request } = liveRegions({
      settleMs: 500,
      since: 1_700_000_000_000,
    });
    const script = args.at(-1) ?? "";
    expect(request).toEqual({ action: "evaluate", script });
    expect(script).toMatch(/\}\)\(1700000000000, 500\)$/);
    // The script is the page's to run, so it has to parse as JavaScript.
    expect(() => new Script(script)).not.toThrow();
  });
});

describe("liveRegionText", () => {
  const since = 1000;
  function output(
    regions: {
      changedAt?: number | null;
      read?: boolean;
      same?: boolean;
      text: string;
    }[],
    loadedAt = 500,
    url = "http://x/contacts",
  ) {
    return {
      loadedAt,
      url,
      regions: regions.map(
        ({ changedAt = null, read = true, same = true, text }) => ({
          changedAt,
          read,
          same,
          text,
        }),
      ),
    };
  }

  it.each([
    {
      name: "a region the step changed",
      regions: [{ changedAt: 1200, text: "Saved Ada as contact #3." }],
      expected: { said: "Saved Ada as contact #3." },
    },
    {
      name: "a message the step wrote again in the same words",
      regions: [{ changedAt: 1001, same: true, text: "Saved." }],
      expected: { said: "Saved." },
    },
    {
      name: "a region whose text the step changed without a change seen in it",
      regions: [{ same: false, text: "Email is required." }],
      expected: { said: "Email is required." },
    },
    {
      name: "a message from before the step",
      regions: [{ changedAt: 400, text: "Saved Grace as contact #2." }],
      expected: {},
    },
    {
      name: "a region with no earlier reading",
      regions: [{ read: false, text: "Last saved two days ago." }],
      expected: { showing: "Last saved two days ago." },
    },
  ])("reads $name", ({ expected, regions }) => {
    expect(liveRegionText(output(regions), since)).toEqual(expected);
  });

  it("reports a change in the document read before the step", () => {
    expect(
      liveRegionText(
        output([{ changedAt: 1200, text: "Saved Ada as contact #3." }]),
        since,
        { before: { loadedAt: 500, url: "http://x/contacts" } },
      ),
    ).toEqual({ said: "Saved Ada as contact #3." });
  });

  it.each([
    {
      name: "a document the step loaded",
      given: output(
        [{ read: false, text: "Free shipping on orders over $35" }],
        1500,
        "http://x/cart",
      ),
      before: undefined,
    },
    {
      name: "another document than the one read before the step",
      given: output(
        [{ changedAt: 1200, text: "Sign in or create account" }],
        800,
        "http://x/signin",
      ),
      before: { loadedAt: 500, url: "http://x/" },
    },
    {
      name: "an address the step moved to in the same document",
      given: output(
        [{ changedAt: 1200, text: "Recommended for you" }],
        500,
        "http://x/product/7",
      ),
      before: { loadedAt: 500, url: "http://x/" },
    },
  ])("reports nothing from $name", ({ before, given }) => {
    expect(liveRegionText(given, since, before && { before })).toEqual({});
  });

  it("leaves out a message the call's output shows, across its line breaks", () => {
    expect(
      liveRegionText(
        output([
          { changedAt: 1200, text: "Saved. Undo" },
          { changedAt: 1200, text: "You are booked." },
        ]),
        since,
        { shown: "Contacts\nSaved.\nUndo\nAda" },
      ),
    ).toEqual({ said: "You are booked." });
  });

  it("keeps several messages inside the budget and counts the rest", () => {
    const { said } = liveRegionText(
      output([
        { changedAt: 1100, text: "a".repeat(300) },
        { changedAt: 1100, text: "b".repeat(150) },
        { changedAt: 1100, text: "Third" },
        { changedAt: 1100, text: "Fourth" },
      ]),
      since,
    );
    // The second is cut to what is left of the budget, with an ellipsis.
    expect(said?.split("\n").map((line) => line.length)).toEqual([
      300, 100, 10,
    ]);
    expect(said?.split("\n").at(-1)).toBe("and 2 more");
  });
});

describe("savedScreenshotPath", () => {
  it.each([
    [
      "✓ Screenshot saved to /work/screenshots/shot-1.png\n",
      "/work/screenshots/shot-1.png",
    ],
    ['✓ Screenshot saved to map.png\n   [1] @e1 button "Save"\n', "map.png"],
    [
      "✓ Screenshot unchanged (revision 3, 0.0000% pixels changed)\n",
      undefined,
    ],
    ["✗ Element not found\n", undefined],
  ])("reads %j", (stdout, expected) => {
    expect(savedScreenshotPath(stdout)).toBe(expected);
  });
});

describe("BrowserFollowUp screenshots", () => {
  it("hands over the last screenshot once", () => {
    const followUp = new BrowserFollowUp();
    followUp.noteScreenshot("/a.png");
    followUp.noteScreenshot("/b.png");
    expect(followUp.takeScreenshot()).toBe("/b.png");
    expect(followUp.takeScreenshot()).toBeUndefined();
  });
});

describe("activeTab", () => {
  const tab = { tabId: "t1", targetId: "tab_1" };

  it("takes the tab the commands are acting on", () => {
    expect(
      activeTab([
        { ...tab, active: false, title: "Other", url: "http://x/" },
        { ...tab, active: true, title: "Sign in", url: "http://x/in" },
      ]),
    ).toEqual({ title: "Sign in", url: "http://x/in" });
  });

  it("falls back to the only tab when none says it is active", () => {
    expect(activeTab([{ ...tab, url: "http://x/" }])).toEqual({
      url: "http://x/",
    });
  });

  it("leaves out a title that is only whitespace", () => {
    expect(
      activeTab([{ ...tab, active: true, title: "  ", url: "http://x/" }]),
    ).toEqual({ url: "http://x/" });
  });
});

describe("pageAfterText", () => {
  function rendered(
    snapshot: Parameters<typeof pageAfterSnapshot>[0],
    after: string,
    extra: {
      said?: string;
      showing?: string;
      title?: string;
      url?: string;
    } = {},
  ) {
    const parsed = pageAfterSnapshot(snapshot, after);
    if (!parsed) {
      throw new Error("expected a page");
    }
    return pageAfterText({ ...parsed, ...extra });
  }

  it("renders a full snapshot", () => {
    expect(rendered(FULL, "open")).toMatchInlineSnapshot(`
      "Page after \`open\` (\`agent-browser snapshot -i --delta\`, run for you). Act on these refs directly instead of taking another snapshot; run one only for what this leaves out (\`snapshot -i --urls\` for link addresses). It lists headings and controls, never the page's text, so missing text is no sign the page is still filling in: \`agent-browser get text body\` reads it with no wait first, and the result names anything still loading.
      - heading "Form" [level=1, ref=e1]
      - button "Add" [ref=e2]
      - button "Remove me" [ref=e3]
      - link "Next page" [ref=e4]
      - checkbox "Agree" [checked=false, ref=e5]"
    `);
  });

  it("renders an unchanged page", () => {
    expect(rendered(UNCHANGED, "click")).toMatchInlineSnapshot(
      `"Page after \`click\` (\`agent-browser snapshot -i --delta\`, run for you): no interactive element changed since the page's last snapshot. Text outside the controls is compared only where the page announces it (below, when it did); read the rest with \`get text\` if the action should have changed it."`,
    );
  });

  it("names the page it is of", () => {
    expect(
      rendered(UNCHANGED, "click", {
        title: "Sign in",
        url: "http://127.0.0.1:8731/signin.html",
      }),
    ).toMatchInlineSnapshot(
      `"Page after \`click\` on “Sign in”, http://127.0.0.1:8731/signin.html (\`agent-browser snapshot -i --delta\`, run for you): no interactive element changed since the page's last snapshot. Text outside the controls is compared only where the page announces it (below, when it did); read the rest with \`get text\` if the action should have changed it."`,
    );
  });

  it("names the page by its address where it has no title", () => {
    expect(
      rendered(UNCHANGED, "click", { url: "http://127.0.0.1:8731/" }),
    ).toMatchInlineSnapshot(
      `"Page after \`click\` on http://127.0.0.1:8731/ (\`agent-browser snapshot -i --delta\`, run for you): no interactive element changed since the page's last snapshot. Text outside the controls is compared only where the page announces it (below, when it did); read the rest with \`get text\` if the action should have changed it."`,
    );
  });

  it("carries what the page said about the action, above the controls", () => {
    expect(
      rendered(DELTA, "click", {
        said: "That password is wrong.",
        title: "Sign in",
        url: "http://127.0.0.1:8731/signin.html",
      }),
    ).toMatchInlineSnapshot(`
      "Page after \`click\` on “Sign in”, http://127.0.0.1:8731/signin.html (\`agent-browser snapshot -i --delta\`, run for you): only what changed since the page's last snapshot is below, and every other element and ref is as it was. If you no longer have that snapshot, run \`agent-browser snapshot -i\`.
      The page's own message: That password is wrong.
      No longer on the page: @e3
      - button "Confirm" [ref=e23]"
    `);
  });

  it("renders the page's messages alone", () => {
    expect(
      pageAfterText({
        after: "click",
        kind: "messages",
        said: "Saved Ada Okafor as contact #1.",
        text: "",
      }),
    ).toMatchInlineSnapshot(`
      "Messages on the page after \`click\` (its live regions, read for you, since \`snapshot -i\` leaves out text):
      The page's own message: Saved Ada Okafor as contact #1."
    `);
  });

  it("renders messages the call's own read of the text left out", () => {
    expect(
      pageAfterText({
        after: "click",
        cut: true,
        kind: "messages",
        said: "You are booked. A confirmation is on its way.",
        text: "",
      }),
    ).toMatchInlineSnapshot(`
      "Messages on the page after \`click\` that the output above leaves out (its live regions, read for you):
      The page's own message: You are booked. A confirmation is on its way."
    `);
  });

  it("lists several messages, and says which may be from before the step", () => {
    expect(
      rendered(UNCHANGED, "click", {
        said: "Saved Ada Lovelace as contact #3.\nThe list has 3 contacts.",
        showing: "Last synced 2 minutes ago.",
      }),
    ).toMatchInlineSnapshot(`
      "Page after \`click\` (\`agent-browser snapshot -i --delta\`, run for you): no interactive element changed since the page's last snapshot. Text outside the controls is compared only where the page announces it (below, when it did); read the rest with \`get text\` if the action should have changed it.
      The page's own messages:
      - Saved Ada Lovelace as contact #3.
      - The list has 3 contacts.
      The page's status text, which may be from before this step: Last synced 2 minutes ago."
    `);
  });

  it("renders a delta", () => {
    expect(rendered(DELTA, "click")).toMatchInlineSnapshot(`
      "Page after \`click\` (\`agent-browser snapshot -i --delta\`, run for you): only what changed since the page's last snapshot is below, and every other element and ref is as it was. If you no longer have that snapshot, run \`agent-browser snapshot -i\`.
      No longer on the page: @e3
      - button "Confirm" [ref=e23]"
    `);
  });
});
