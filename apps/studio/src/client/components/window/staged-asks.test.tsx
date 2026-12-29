import {
  beginReplySendAtom,
  keepChatBoxAtom,
  replyLinksAtom,
  takeBackReplyAtom,
  takeUpBoxAtom,
} from "@/client/drafts/chat-box";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { type Draft } from "@/shared/drafts";
import { TabIdSchema } from "@/shared/tabs";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { createStore, useAtomValue } from "jotai";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { seedAppTabsAtom } from "./app-tabs";
import {
  type AskDestination,
  composerBeside,
  type StagedAsk,
  stagedAsksAtom,
  useComposerAsks,
  useMoveAsks,
} from "./staged-asks";
import { seedWindowTabsAtom } from "./window-tabs";
import { draftUpIn, type WindowTabs } from "@/shared/window/tab-model";
import { chatHref, groupHref, newChatHref } from "@/shared/window/window-href";

afterEach(() => {
  resetDrafts();
});

const ask = (id: string, createdAt: number): StagedAsk => ({
  createdAt,
  id,
  instruction: "",
  path: "/Users/mac-user/notes.md",
  target: `line ${createdAt.toString()}`,
});

/** A window with one new chat's draft, listening to main as a mounted one does. */
function window() {
  resetDrafts([{ createdAt: 1, id: "d1", updatedAt: 1, words: "" }]);
  const store = createStore();
  store.sub(draftsAtom, () => undefined);
  store.set(stagedAsksAtom, [ask("a", 1), ask("b", 2)]);
  const draftAsks = () =>
    store.get(draftsAtom).find((draft) => draft.id === "d1")?.asks;
  const move = (ids: string[], destination: AskDestination) => {
    store.set(stagedAsksAtom, (current) =>
      current.map((each) =>
        ids.includes(each.id) ? { ...each, destination } : each,
      ),
    );
  };
  return { draftAsks, move, store };
}

describe("asks moved into a new chat's draft", () => {
  it("are kept with the draft, and still listed in their order", () => {
    const { draftAsks, move, store } = window();
    move(["a"], { draftId: "d1" });

    expect(draftAsks()).toEqual([ask("a", 1)]);
    expect(store.get(stagedAsksAtom)).toEqual([
      { ...ask("a", 1), destination: { draftId: "d1" } },
      ask("b", 2),
    ]);
  });

  it("come back with the draft in a window that never held them", () => {
    // Main's drafts as a relaunch reads them.
    resetDrafts([
      {
        asks: [ask("a", 1), ask("b", 2)],
        createdAt: 1,
        id: "d1",
        updatedAt: 1,
        words: "",
      },
    ]);
    const other = createStore();
    other.sub(draftsAtom, () => undefined);
    expect(other.get(stagedAsksAtom).map((each) => each.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("leave the draft as they go back to their file or are sent", () => {
    const { draftAsks, store } = window();
    store.set(stagedAsksAtom, (current) =>
      current.map((each) => ({
        ...each,
        destination: { draftId: "d1" },
      })),
    );
    store.set(stagedAsksAtom, (current) =>
      current.flatMap((each) => {
        if (each.id === "b") {
          return [];
        }
        const { destination: _moved, ...waiting } = each;
        return [waiting];
      }),
    );

    expect(draftAsks()).toBeUndefined();
    expect(store.get(stagedAsksAtom)).toEqual([ask("a", 1)]);
  });
});

describe("asks moved into a chat's box beside their file", () => {
  const CHAT = ChatIdSchema.parse("2026-10-01-roofer");
  const GROUP = "group:roof";
  const WINDOW_TAB = TabIdSchema.parse("w");
  const reply = (fields: Partial<Draft>): Draft => ({
    chatId: CHAT,
    createdAt: 1,
    id: "r1",
    updatedAt: 1,
    words: "",
    ...fields,
  });

  /** The chat up in its group, with what its box shows as pills, and what presses the file's button. */
  function beside(drafts: Draft[]) {
    resetDrafts(drafts);
    let move: (ids: string[]) => void = () => undefined;
    const Beside = () => {
      const asks = useMoveAsks();
      const inBox = useAtomValue(replyLinksAtom(CHAT));
      const pills = useComposerAsks({ draftId: inBox?.draftId });
      useEffect(() => {
        move = asks.move;
      });
      return <p>{pills.map(({ id }) => id).join(" ")}</p>;
    };
    const { container, store } = renderWithProviders(<Beside />);
    act(() => {
      store.set(takeUpBoxAtom, CHAT);
      store.set(seedAppTabsAtom, {
        recentlyClosed: [],
        selectedId: WINDOW_TAB,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref(GROUP) }],
      });
      store.set(seedWindowTabsAtom, {
        activeByGroup: { [GROUP]: "c" },
        tabs: [{ group: GROUP, href: chatHref(CHAT), id: "c", kind: "screen" }],
      });
      store.set(stagedAsksAtom, (current) => [...current, ask("a", 1)]);
    });
    act(() => {
      move(["a"]);
    });
    const replies = () =>
      store.get(draftsAtom).map(({ asks, words }) => ({ asks, words }));
    return { pills: () => container.textContent, replies, store };
  }

  it("are kept with the reply in it, words and all", () => {
    const { pills, replies } = beside([reply({ words: "Here is the quote" })]);
    expect(replies()).toEqual([
      { asks: [ask("a", 1)], words: "Here is the quote" },
    ]);
    expect(pills()).toBe("a");
  });

  it("make the reply where the box has none, which emptying the box leaves", () => {
    const { pills, replies, store } = beside([]);
    expect(replies()).toEqual([{ asks: [ask("a", 1)], words: "" }]);

    act(() => {
      store.set(keepChatBoxAtom, {
        chatId: CHAT,
        hasItems: false,
        words: "",
      });
    });
    expect(replies()).toEqual([{ asks: [ask("a", 1)], words: "" }]);
    expect(pills()).toBe("a");
  });

  it("go with the reply as it is sent, and come back to the box with it", () => {
    const { pills, store } = beside([]);
    let draftId = "";
    act(() => {
      ({ draftId } = store.set(beginReplySendAtom, {
        chatId: CHAT,
        words: "",
      }));
    });
    expect(pills()).toBe("");

    act(() => {
      store.set(takeBackReplyAtom, { chatId: CHAT, draftId, isBoxEmpty: true });
    });
    expect(pills()).toBe("a");
  });
});

describe("the box beside a page", () => {
  const ROOFER = ChatIdSchema.parse("2026-10-01-roofer");
  const GROUP = "group:one";
  /** A group with the page `p` on the left and `beside` up on the right. */
  const split = (beside: string): WindowTabs => ({
    activeByGroup: { [GROUP]: "p" },
    besideByGroup: { [GROUP]: "b" },
    tabs: [
      { group: GROUP, href: "/apps/gmail", id: "p", kind: "screen" },
      { group: GROUP, href: beside, id: "b", kind: "screen", side: 1 },
    ],
  });

  it.each([
    ["a chat's reply box", chatHref(ROOFER), { chatId: ROOFER, scope: "chat" }],
    ["a new chat's box", newChatHref("d1"), { scope: "newChat", tabId: "b" }],
    ["none beside a page", "/files", undefined],
  ])("is %s", (_case, beside, box) => {
    expect(composerBeside(split(beside), "p")).toEqual(box);
  });

  it.each([
    ["a new chat written in", newChatHref("d1"), { draftId: "d1", tabId: "b" }],
    ["none for a chat", chatHref(ROOFER), undefined],
  ])("takes asks into %s", (_case, beside, draft) => {
    expect(draftUpIn(split(beside), GROUP)).toEqual(draft);
  });

  it("is none in a group of one side", () => {
    const one: WindowTabs = {
      activeByGroup: { [GROUP]: "p" },
      tabs: [
        { group: GROUP, href: "/apps/gmail", id: "p", kind: "screen" },
        { group: GROUP, href: chatHref(ROOFER), id: "c", kind: "screen" },
      ],
    };
    expect(composerBeside(one, "p")).toBeUndefined();
  });
});
