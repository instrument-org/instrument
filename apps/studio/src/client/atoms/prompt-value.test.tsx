import { type PromptEditorRef } from "@/client/components/prompt-editor";
import { type ChatId } from "@instrument-org/workspace/client";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import { createStore } from "jotai";
import { isEqual } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  beginReplySendAtom,
  chatBoxesAtom,
  swapInReplyAtom,
} from "@/client/drafts/chat-box";
import { bindNewChatBoxAtom } from "@/client/drafts/new-chat-box";
import { flushWords } from "@/client/drafts/settle-words";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { type Draft, type DraftOp } from "@/shared/drafts";
import { chatHref } from "@/shared/window/window-href";

import {
  appendDictationToPromptAtom,
  draftKeyString,
  landingKeyAtom,
  type PromptDraftKey,
  promptDraftRefAtom,
  releasePromptDraftRefAtom,
  spokenIntoAtom,
  typedWordsAtom,
} from "./prompt-value";

const KEY = {
  chatId: "2026-10-21-dishwashers" as ChatId,
  scope: "chat",
} satisfies PromptDraftKey;

/** An editor that records the dictated words it was given. */
function editor() {
  const appended: string[] = [];
  const ref = {
    appendDictation: (text: string) => {
      appended.push(text);
    },
  } as unknown as PromptEditorRef; // only appendDictation is reached here
  return { appended, ref };
}

const applied = vi.hoisted(() => [] as { type: string }[]);
vi.mock("@/shared/drafts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/drafts")>();
  return {
    ...actual,
    applyDraftOps: (drafts: Draft[], ops: DraftOp[]) => {
      applied.push(...ops);
      return actual.applyDraftOps(drafts, ops);
    },
  };
});
const tab = vi.hoisted(() => ({
  href: undefined as string | undefined,
  replace: vi.fn(),
}));
vi.mock("@/client/lib/group-tab-router-registry", () => ({
  getGroupTabRouter: () =>
    tab.href === undefined
      ? undefined
      : { history: { location: { href: tab.href }, replace: tab.replace } },
}));

describe("where a take's words go", () => {
  const CHAT = KEY.chatId;
  const TAB = { scope: "newChat", tabId: "tab" } satisfies PromptDraftKey;
  const draft = (id: string, fields: Partial<Draft> = {}): Draft => ({
    createdAt: 1,
    id,
    updatedAt: 1,
    words: "",
    ...fields,
  });

  /** A window with these drafts, `spoken` in one of its boxes and landed after `meanwhile`. */
  function landed(
    drafts: Draft[],
    key: PromptDraftKey,
    before: (store: ReturnType<typeof createStore>) => void,
    meanwhile: (store: ReturnType<typeof createStore>) => void,
  ) {
    resetDrafts(drafts);
    const store = createStore();
    store.sub(draftsAtom, () => undefined);
    before(store);
    const spoken = store.set(spokenIntoAtom, key);
    meanwhile(store);
    const at = store.set(landingKeyAtom, spoken);
    store.set(appendDictationToPromptAtom, { key: at, text: "buy oat milk" });
    vi.runAllTimers();
    return {
      isInBox: isEqual(at, key),
      words: store
        .get(draftsAtom)
        .map(({ chatId, words }) => [
          chatId === undefined ? "new chat" : "reply",
          stripDictatedMarks(words),
        ]),
    };
  }
  const bind = (draftId: string) => (store: ReturnType<typeof createStore>) => {
    store.set(bindNewChatBoxAtom, { draftId, tabId: TAB.tabId });
  };
  const swapIn =
    (draftId: string, words = "") =>
    (store: ReturnType<typeof createStore>) => {
      store.set(swapInReplyAtom, { chatId: CHAT, draftId, words });
    };
  const LETTER = draft("letter", { words: "Letter" });
  const LIST = draft("list", { words: "List" });
  const YES = draft("yes", { chatId: CHAT, words: "Yes" });
  const NO = draft("no", { chatId: CHAT, words: "No" });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetDrafts();
    tab.href = undefined;
    applied.length = 0;
  });

  it("is the draft a new chat's box had, once the box has moved on to another", () => {
    expect(landed([LETTER, LIST], TAB, bind("list"), bind("letter"))).toEqual({
      isInBox: false,
      words: [
        ["new chat", "Letter"],
        ["new chat", "List buy oat milk"],
      ],
    });
  });

  it("is a draft of its own for a take begun in an empty box that has taken up another", () => {
    expect(landed([LETTER], TAB, () => undefined, bind("letter"))).toEqual({
      isInBox: false,
      words: [
        ["new chat", "Letter"],
        ["new chat", "buy oat milk"],
      ],
    });
  });

  it.each([
    ["the box of the chat its new chat became", chatHref(CHAT), "reply"],
    ["a draft of its own once its tab is another page", "/files", "new chat"],
    ["a draft of its own once its tab is closed", undefined, "new chat"],
  ])("is %s, the tab left where it is", (_case, href, kind) => {
    const { isInBox, words } = landed(
      [],
      TAB,
      () => {
        tab.href = "/chats";
      },
      () => {
        tab.href = href;
      },
    );
    expect(isInBox).toBe(false);
    // No tab names a draft of its own, which a launch throws away unless kept.
    expect(applied.some(({ type }) => type === "keep")).toBe(
      kind === "new chat",
    );
    expect(words).toEqual([[kind, "buy oat milk"]]);
    expect(tab.replace).not.toHaveBeenCalled();
  });

  it("is a reply of its own for a take begun in a chat's empty box that has another swapped in", () => {
    expect(
      landed(
        [YES],
        KEY,
        (store) => store.set(chatBoxesAtom, { [CHAT]: null }),
        swapIn("yes"),
      ),
    ).toEqual({
      isInBox: false,
      words: [
        ["reply", "Yes"],
        ["reply", "buy oat milk"],
      ],
    });
  });

  it("is the reply it was spoken for, waiting beside the box by now", () => {
    expect(
      landed([YES, NO], KEY, swapIn("no", "Yes"), swapIn("yes", "No")),
    ).toEqual({
      isInBox: false,
      words: [
        ["reply", "Yes"],
        ["reply", "No buy oat milk"],
      ],
    });
  });

  it.each([
    [
      "made of words typed into it since",
      () => undefined,
      (store: ReturnType<typeof createStore>) => {
        vi.advanceTimersByTime(1);
        store.set(typedWordsAtom, { key: KEY, words: "Also" });
        flushWords(draftKeyString(KEY));
      },
      [["reply", "Also buy oat milk"]],
    ],
    [
      "emptied as its reply was sent",
      swapIn("no"),
      (store: ReturnType<typeof createStore>) => {
        store.set(beginReplySendAtom, { chatId: CHAT, words: "No" });
      },
      [
        ["reply", "No"],
        ["reply", "buy oat milk"],
      ],
    ],
  ])("is the box still, %s", (_case, before, meanwhile, words) => {
    const drafts = words.length === 1 ? [] : [NO];
    expect(landed(drafts, KEY, before, meanwhile)).toEqual({
      isInBox: true,
      words,
    });
  });
});

describe("the live composer for a draft shown in two tabs", () => {
  it("stays the other tab's when the first tab's composer goes away", () => {
    const store = createStore();
    const first = editor();
    const second = editor();
    store.set(promptDraftRefAtom(KEY), first.ref);
    store.set(promptDraftRefAtom(KEY), second.ref);

    store.set(releasePromptDraftRefAtom, {
      editor: first.ref,
      keyed: draftKeyString(KEY),
    });
    store.set(appendDictationToPromptAtom, {
      key: KEY,
      text: "and a quiet one",
    });

    expect(store.get(promptDraftRefAtom(KEY))).toBe(second.ref);
    expect(second.appended).toEqual(["and a quiet one"]);
  });

  it("is let go when the live composer goes away", () => {
    const store = createStore();
    const only = editor();
    store.set(promptDraftRefAtom(KEY), only.ref);

    store.set(releasePromptDraftRefAtom, {
      editor: only.ref,
      keyed: draftKeyString(KEY),
    });

    expect(store.get(promptDraftRefAtom(KEY))).toBeNull();
  });
});
