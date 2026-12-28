import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { cdp } from "vitest/browser";
import { z } from "zod";

import { SessionMarkdown } from "./session-markdown";

const ROWS = 600;
const WORDS = 20;

// A reply streaming in a window with a lot else on screen.
const Window = ({ reply }: { reply: string }) => (
  <div>
    <div>
      <SessionMarkdown isStreaming markdown={reply} />
    </div>
    <ul>
      {Array.from({ length: ROWS }, (_, index) => (
        <li key={index}>
          <span>Row {index}</span>
        </li>
      ))}
    </ul>
  </div>
);

const TraceEvent = z.object({
  args: z.object({ elementCount: z.number().optional() }).optional(),
  name: z.string(),
  pid: z.number(),
  tid: z.number(),
  ts: z.number(),
});

// One pair of listeners for the file: Vitest's `once` and `off` on a CDP
// session throw in its server.
let events: z.output<typeof TraceEvent>[] = [];
let traceComplete = () => {};
let listening = false;
function traceSession() {
  const session = cdp();
  if (!listening) {
    listening = true;
    session.on("Tracing.dataCollected", ({ value }: { value: unknown[] }) => {
      for (const item of value) {
        const event = TraceEvent.safeParse(item);
        if (event.success) events.push(event.data);
      }
    });
    session.on("Tracing.tracingComplete", () => traceComplete());
  }
  return session;
}

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * How many elements Chromium restyles for each word a reply gains once a code
 * block has streamed into it, as the median over a run of words. Read from a
 * trace's `UpdateLayoutTree` events on this page's thread: a count, which does
 * not move with how busy the machine is.
 */
async function restyledPerWord() {
  const screen = await renderInBrowser(<Window reply="A plan:" />);
  const show = async (reply: string) => {
    await screen.rerender(<Window reply={reply} />);
    await nextFrame();
  };
  // The block arrives a line at a time and closes, as a model writes one.
  let reply = "A plan:\n\n- one\n- two\n\n```ts\n";
  await show(reply);
  for (const line of ["const a = 1;\n", "const b = 2;\n", "```\n\n", "Then"]) {
    reply += line;
    await show(reply);
  }

  const session = traceSession();
  events = [];
  const complete = new Promise<void>((resolve) => {
    traceComplete = resolve;
  });
  await session.send("Tracing.start", {
    traceConfig: {
      includedCategories: ["devtools.timeline", "blink.user_timing"],
    },
  });
  const mark = `restyle-run-${crypto.randomUUID()}`;
  performance.mark(mark);
  for (let index = 0; index < WORDS; index++) {
    reply += ` word${index}`;
    await show(reply);
  }
  await session.send("Tracing.end");
  await complete;

  const start = events.find((event) => event.name === mark);
  if (!start) throw new Error("the trace has no mark from this page");
  const counts = events
    .filter(
      (event) =>
        event.name === "UpdateLayoutTree" &&
        event.pid === start.pid &&
        event.tid === start.tid &&
        event.ts >= start.ts,
    )
    .map((event) => event.args?.elementCount ?? 0)
    .filter((count) => count > 0)
    .toSorted((a, b) => a - b);
  return {
    elements: document.querySelectorAll("*").length,
    median: counts[Math.floor(counts.length / 2)] ?? 0,
    recalcs: counts.length,
  };
}

// What makes each word restyle the window is three things in one sheet, none
// of which costs anything alone (`scripts/check-has-selectors.ts` has them): a
// `:has()` tried on every ancestor of the block, a `:has()` argument any
// element matches, and a `:has()` rule that restyles everything under its
// element. The app's sheet has the second. One Tailwind class brings the
// third, a `group-has-*` with `[&>*]`, so the tests add it here, and a rule
// that brings the first is counted whether or not the app has such a class.
const RESTYLES_ALL_UNDER = `
  :is(:where(.group\\/tile):has(:is(button[data-state="open"])) *) > * { pointer-events: auto }`;

async function restyledPerWordWith(css: string) {
  const sheet = document.createElement("style");
  sheet.textContent = css;
  document.head.append(sheet);
  try {
    return await restyledPerWord();
  } finally {
    sheet.remove();
  }
}

// The check reads the sheet for the first rule's shape. This reads what
// Chromium does with the whole sheet on a reply drawn by the app's own
// components, so it also fails for a rule the shape check passes, such as one
// anchored by a class every wrapper has.
it("restyles a few elements, not the window, for each word a reply gains after a code block", async () => {
  const { elements, median, recalcs } =
    await restyledPerWordWith(RESTYLES_ALL_UNDER);

  expect(elements).toBeGreaterThan(ROWS * 2);
  expect(recalcs).toBeGreaterThanOrEqual(WORDS / 2);
  expect(median).toBeLessThan(50);
});

// The same reply with the rule the app once had, so a pass above means the
// sheet is clean and not that the count stopped seeing the problem. If this
// starts failing, either the app's sheet has lost its `:has()` argument any
// element matches, which this can add for itself, or Chromium has changed and
// such a rule no longer costs a restyle of the window: the shape check can go.
it("counts a restyle of the window once a rule tries :has() on every ancestor of the block", async () => {
  const { median } = await restyledPerWordWith(`${RESTYLES_ALL_UNDER}
    .prose-custom > div:first-child:has(pre) pre { margin-top: 0 }
    .prose-custom > div:last-child:has(pre) pre { margin-bottom: 0 }`);

  expect(median).toBeGreaterThan(ROWS);
});
