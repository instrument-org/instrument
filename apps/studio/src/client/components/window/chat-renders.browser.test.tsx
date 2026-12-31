// First: React reads the counter's hook as it loads.
import { grown, type Renders, rendersOf, settled } from "@/tests/render-count";
import { chatDrawn, renderAppWindow } from "@/tests/app-window";
import { restylesOf } from "@/tests/restyles";
import {
  applyFeedEvent,
  type ChatId,
  ChatIdSchema,
  lastTurnsOf,
  type TranscriptFeed,
} from "@instrument-org/workspace/client";
import { noop } from "radashi";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { transcriptFeedOptions } from "@/client/components/transcript/use-transcript-feed";
import { chatBoxWordsKey } from "@/client/drafts/chat-box";
import {
  flushWords,
  hasWaitingWords,
  WORDS_SETTLE_MS,
} from "@/client/drafts/settle-words";
import { sharedQueryClient } from "@/client/lib/tab-router";
import {
  buildFrames,
  type Frame,
} from "@/client/routes/debug/-transcript/frames";
import {
  activity,
  prose,
  stop,
  user,
} from "@/client/routes/debug/-transcript/script";
import { rpcClient } from "@/client/rpc/client";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { runWindowCommand } from "./use-window-commands";

// What a reply streaming in and a key typed into the reply box render, in a
// short chat and a long one, counted as the studio-drive probe counts
// (`perf-chat-turns.mjs`). The turns already in a chat stay as they were
// for both, so neither may cost more in the long chat than in the short one.
//
// A failure names what rendered. To see why, run the probe on the running app
// with those components in its `watch`, which says which prop, state or
// context changed. A limit raised on purpose says why in its commit.

// The window's clock stands still: every line with a time in it renders as a
// minute turns, and a count that took one in would blame the turns above.
vi.mock("@/client/lib/relative-time", async (importOriginal) => {
  const stands = () => noop;
  return {
    ...(await importOriginal<typeof import("@/client/lib/relative-time")>()),
    clockSubscriber: () => stands,
  };
});

const FILE = "src/client/components/window/chat-renders.browser.test.tsx";

const HOUR_MS = 3_600_000;
const START = Date.UTC(2026, 0, 5, 9);

/** Longer than the test, for a timer the test runs by hand. */
const HELD_MS = 600_000;

const SHORT = 5;
const LONG = 40;

/**
 * What one more drawn turn above may add to a streamed update or a
 * keystroke, in components rendered, run by run: nothing today. A turn drawn
 * again is at least its own row and the parts in it, several components, so
 * half of one is slack, never a turn.
 */
const PER_TURN = 0.5;

/**
 * A chat's turns so far, then a reply coming out over a dozen updates. Each
 * turn is sent two hours after the one before, so each opens under a line
 * with its time, as in a chat kept over days.
 */
function framesOf(turns: number): Frame[] {
  const frames = buildFrames(
    [
      ...Array.from({ length: turns }, (_, index) => [
        user(`Message ${index + 1}: what changed on the page this time?`),
        activity(`Looking at the page, pass ${index + 1}`),
        prose(
          `Pass ${index + 1}: the title is the same, and the second section moved up.\n\nNothing else changed since the last time you asked.`,
        ),
        stop(),
      ]).flat(),
      user("And now?"),
      prose(
        "Pass again: the title is the same, and the second section moved up. Nothing else changed since the last time you asked, and the footer still links to the same three pages it did before.",
        12,
      ),
    ],
    Date.now() - 600_000,
  );
  const last = frames.at(-1)?.messages ?? [];
  const sentAt = new Map(
    last.map((message, index) => {
      const turn = last
        .slice(0, index + 1)
        .filter((each) => each.role === "user").length;
      return [message.id, START + turn * 2 * HOUR_MS + index * 1000] as const;
    }),
  );
  for (const message of frames.flatMap((frame) => frame.messages)) {
    message.metadata.createdAt = new Date(
      sentAt.get(message.id) ?? message.metadata.createdAt.getTime(),
    );
  }
  return frames;
}

/** The turns each seeded chat shows, by chat: the last page the feed sends of it. */
const turnsSent = new Map<ChatId, number>();

/** Puts a chat where the window reads it, and hands back its reply's updates, each sent to the window when called. */
function seedChat(id: ChatId, turns: number) {
  const frames = framesOf(turns);
  const sessionId = frames.at(-1)?.messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("the chat's frames have no session");
  }
  const now = new Date();
  const chat: Chat = {
    archived: false,
    holds: { apps: [], files: [], sites: [] },
    id,
    firstAsk: "Message 1",
    lastUserMessageAt: now.getTime(),
    messageCount: 0,
    latest: { at: now.getTime(), kind: "reply", text: "Pass" },
    sessionId,
    starred: false,
    status: "working",
    title: `Passes over ${turns.toString()} turns`,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: true,
  };
  sharedQueryClient.setQueryData(
    chatListOptions().queryKey,
    (chats: Chat[] | undefined) => [...(chats ?? []), chat],
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.info.experimental_liveOptions({
      input: { id },
    }).queryKey,
    { createdAt: now, id, title: chat.title, updatedAt: now },
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.folders.experimental_liveOptions({
      input: { id },
    }).queryKey,
    {},
  );
  const feedKey = transcriptFeedOptions({ id, sessionId }).queryKey;
  // What the feed sends: the session's last page, never the turns above it,
  // which would draw again every turn the window let go of while hidden.
  const show = (frame: Frame) => {
    const page = lastTurnsOf(frame.messages, { sessionId });
    turnsSent.set(
      id,
      page.messages.filter((message) => message.role === "user").length,
    );
    sharedQueryClient.setQueryData(
      feedKey,
      (current: TranscriptFeed | undefined) =>
        applyFeedEvent(current, { kind: "reset", ...page }),
    );
  };
  // From the frame the reply first shows in.
  const asked = frames.findLastIndex((frame) => frame.mark.kind === "user");
  const reply = frames.slice(asked + 1);
  const [first, ...updates] = reply;
  if (!first || updates.length < 2) {
    throw new Error("the reply comes out over too few frames");
  }
  show(first);
  return updates.slice(0, 2).map((frame) => () => {
    show(frame);
  });
}

/**
 * The turns of the tab up, by their rows' `data-turn-id`: all of them, and
 * those drawn rather than standing as boxes far from view.
 */
function turnsShown() {
  const rows = document.querySelectorAll<HTMLElement>(
    "[data-app-tab-active] [data-turn-id]",
  );
  const all = new Set<string>();
  const boxed = new Set<string>();
  for (const row of rows) {
    const turn = row.dataset.turnId ?? "";
    all.add(turn);
    if (row.hasAttribute("data-placeholder")) {
      boxed.add(turn);
    }
  }
  return { all: all.size, drawn: all.size - boxed.size };
}

/** Fails unless the tab up shows the turns the feed sent of chat `id`. */
function expectShown(id: ChatId) {
  const shown = turnsShown().all;
  const sent = turnsSent.get(id) ?? 0;
  expect(
    shown,
    `${id} shows ${shown.toString()} turns, not the ${sent.toString()} sent of it: the chat did not open, so nothing after this measures it.`,
  ).toBe(sent);
}

/** Opens a chat seeded with `seedChat` in the group up. */
async function open(id: ChatId) {
  window.__studioDrive?.goto(`/chats/${id}`);
  await chatDrawn();
  expectShown(id);
}

/** Brings up the group showing the chat seeded with `turns`, by its row in the sidebar. */
async function bringUp(id: ChatId, turns: number) {
  const title = `Passes over ${turns.toString()} turns`;
  const row = [
    ...document.querySelectorAll<HTMLElement>("[data-group-row]"),
  ].find((each) => each.textContent.includes(title));
  if (!row) {
    throw new Error(`no group row shows ${title}`);
  }
  await userEvent.click(row);
  await chatDrawn();
  expectShown(id);
}

/**
 * The chat up: its reply's updates, then keys typed into its box. Each key's
 * words are written into the chat's draft within its own count, as the
 * settle timer would write them, so whether a write lands in a count never
 * turns on how long the window took.
 */
async function measure(id: ChatId, updates: (() => void)[]) {
  const streamed: Renders[] = [];
  for (const update of updates) {
    streamed.push(await rendersOf(update));
  }
  const box = document.querySelector<HTMLElement>(
    "[data-app-tab-active] [contenteditable=true]",
  );
  if (!box) {
    throw new Error("the chat has no reply box");
  }
  box.focus();
  const words = chatBoxWordsKey(id);
  // The first key into the empty box makes the chat's draft; the next one
  // changes it.
  const typed: Renders[] = [];
  // The settle timer is set but never runs here: a keypress round trip on a
  // loaded runner outlasts it, and the words it wrote were then gone before
  // the test could see them waiting.
  const { setTimeout: setRealTimeout } = globalThis;
  const timers = vi
    .spyOn(globalThis, "setTimeout")
    .mockImplementation((run, delay, ...rest) =>
      delay === WORDS_SETTLE_MS
        ? setRealTimeout(noop, HELD_MS)
        : setRealTimeout(run, delay, ...rest),
    );
  try {
    for (const key of "ab") {
      typed.push(
        await rendersOf(async () => {
          await userEvent.keyboard(key);
          await expect.poll(() => hasWaitingWords(words)).toBe(true);
          flushWords(words);
        }),
      );
    }
  } finally {
    timers.mockRestore();
  }
  return { streamed, typed };
}

it("costs a streamed update and a keystroke the same however many turns are above", async () => {
  await renderAppWindow();
  const shortId = ChatIdSchema.parse("short-chat");
  const longId = ChatIdSchema.parse("long-chat");
  // Both chats in the list and open in a group each before either is
  // measured, so the window around them is the same for both.
  const shortUpdates = seedChat(shortId, SHORT);
  const longUpdates = seedChat(longId, LONG);
  await open(shortId);
  runWindowCommand("newChat");
  await settled();
  await open(longId);
  await bringUp(shortId, SHORT);
  const shortDrawn = turnsShown().drawn;
  const short = await measure(shortId, shortUpdates);
  await bringUp(longId, LONG);
  const longDrawn = turnsShown().drawn;
  const long = await measure(longId, longUpdates);
  // A turn far from view stands as an empty box, so the turns the long chat
  // has drawn beyond the short one's are what a turn rendering again would
  // show in; its boxes rendering at all count against those as well.
  const drawnAbove = Math.max(longDrawn - shortDrawn, 1);
  expect(
    longDrawn,
    "the long chat draws no more turns than the short one, so nothing here measures a turn above",
  ).toBeGreaterThan(shortDrawn);

  const failures = (["streamed", "typed"] as const).flatMap((action) => {
    const runs = short[action].map((before, index) => {
      const after = long[action][index] ?? before;
      return {
        after,
        before,
        each: (after.fibers - before.fibers) / drawnAbove,
        index,
      };
    });
    const worst = runs.reduce((most, run) =>
      run.each > most.each ? run : most,
    );
    return worst.each <= PER_TURN
      ? []
      : [
          `${action}, run ${(worst.index + 1).toString()} of ${runs.length.toString()}: ${worst.before.fibers.toString()} components rendered in a chat of ${SHORT.toString()} turns (${shortDrawn.toString()} drawn), ${worst.after.fibers.toString()} in one of ${LONG.toString()} (${longDrawn.toString()} drawn): ${worst.each.toFixed(1)} more for each drawn turn above, past the ${PER_TURN.toString()} allowed. What rendered more in the long chat: ${grown(worst.before, worst.after)}.`,
        ];
  });
  expect(
    failures,
    `Turns already in a chat render again (${FILE}). Find the prop or context a turn reads that changes on each update and keep it steady; see the notes atop the file.`,
  ).toEqual([]);
}, 60_000);

/**
 * The most elements one streamed update or keystroke may restyle in a single
 * pass: what it adds, and a few around it.
 */
const RESTYLED = 100;

// A stylesheet rule can make each word of a reply restyle the whole window
// while React renders next to nothing, and on an older computer that is a
// tenth of a second a word. The window is the app's own, so every wrapper a
// `:has()` rule marks is there (`scripts/check-has-selectors.ts`).
it("restyles a few elements, not the window, for a streamed update and a keystroke", async () => {
  await renderAppWindow();
  const id = ChatIdSchema.parse("restyled-chat");
  const updates = seedChat(id, LONG);
  await open(id);
  const elements = document.querySelectorAll("*").length;
  expect(elements).toBeGreaterThan(RESTYLED * 5);

  const streamed: number[] = [];
  for (const update of updates) {
    streamed.push(...(await restylesOf(() => rendersOf(update))));
  }
  const box = document.querySelector<HTMLElement>(
    "[data-app-tab-active] [contenteditable=true]",
  );
  box?.focus();
  await settled();
  const typed = await restylesOf(() => userEvent.keyboard("ab"));

  expect(streamed.length).toBeGreaterThan(0);
  expect(typed.length).toBeGreaterThan(0);
  expect(
    { streamed: Math.max(...streamed), typed: Math.max(...typed) },
    `The window has ${elements.toString()} elements.`,
  ).toEqual({
    streamed: expect.toSatisfy((most: number) => most < RESTYLED),
    typed: expect.toSatisfy((most: number) => most < RESTYLED),
  });
}, 60_000);
