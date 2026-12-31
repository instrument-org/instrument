import { type PromptEditorRef } from "@/client/components/prompt-editor";
import { type PromptInputDraft } from "@/client/components/prompt-input";
import {
  chatBoxesAtom,
  chatBoxWordsKey,
  keepChatBoxAtom,
  replyInBox,
} from "@/client/drafts/chat-box";
import {
  draftInNewChatBox,
  keepNewChatBoxAtom,
  newChatBoxesAtom,
  newChatWordsKey,
  screenOfTab,
} from "@/client/drafts/new-chat-box";
import { flushWords, settleWords } from "@/client/drafts/settle-words";
import {
  applyDraftOpsAtom,
  draftsAtom,
  updateDraftAtom,
} from "@/client/drafts/store";
import { type Draft, isOnItsWay } from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/client";
import { appendDictatedText } from "@/client/lib/dictation-text";
import { keptByIdAtom, withKept } from "@/client/lib/kept-by-id";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { dictatedToken } from "@instrument-org/shared/dictated-text";
import { atom, type Getter } from "jotai";
import { atomFamily } from "jotai/utils";
import { isEqual } from "radashi";
import { type RefObject } from "react";
import { ulid } from "ulid";
import { z } from "zod";

// A composer writes into one of four things:
//  - chat: the reply in one chat's box, a draft of its own in Drafts (see
//    `chat-box.ts`), so a reply left half-typed is there on coming back,
//    survives a relaunch, and the inbox can say the chat has one.
//  - draft: a new chat's draft, whose words are the draft's own.
//  - newChat: the new chat a window tab's Chat screen writes with no chat
//    open, into the draft its first words make (see `new-chat-box.ts`).
//  - transient: a composer that starts from a prefill and is meant to be thrown
//    away, like the one on a skill page. Nothing is shared, so walking away
//    from the surface loses the words instead of carrying them to the next
//    skill and to the new-tab composer; only the window coming back (a
//    reload, a renderer crash, a relaunch) finds them where they were.
export type PromptDraftKey =
  | { draftId: string; scope: "draft" }
  | { id: string; scope: "transient" }
  | { chatId: ChatId; scope: "chat" }
  | { scope: "newChat"; tabId: string };

/** One string per composer, for keying anything that has to re-key with what it writes into. */
export function draftKeyString(key: PromptDraftKey): string {
  switch (key.scope) {
    case "chat": {
      return chatBoxWordsKey(key.chatId);
    }
    case "draft": {
      return `draft:${key.draftId}`;
    }
    case "newChat": {
      return newChatWordsKey(key.tabId);
    }
    case "transient": {
      return `transient:${key.id}`;
    }
  }
}

// Transient words, kept with the window until the composer unmounts or
// re-keys, which discards them; a reload unmounts nothing.
const transientWordsAtom = keptByIdAtom(
  WINDOW_KEPT_FILE,
  "transient-composer-words.v1",
  z.string(),
);

/** The draft a composer writes into, while there is one. A transient composer has none. */
function draftWritten(get: Getter, key: PromptDraftKey): Draft | undefined {
  switch (key.scope) {
    case "chat": {
      return replyInBox(get(draftsAtom), get(chatBoxesAtom), key.chatId);
    }
    case "draft": {
      return get(draftsAtom).find((draft) => draft.id === key.draftId);
    }
    case "newChat": {
      return draftInNewChatBox(
        get(draftsAtom),
        get(newChatBoxesAtom),
        key.tabId,
      );
    }
    case "transient": {
      return undefined;
    }
  }
}

/**
 * The words a composer's draft has, as last written: what a composer starts
 * from as it mounts, and what is added to when no composer is mounted. The
 * composer itself has what is being typed, which reaches this a beat later.
 */
export const storedWordsAtom = atomFamily(
  (key: PromptDraftKey) =>
    atom((get) =>
      key.scope === "transient"
        ? (get(transientWordsAtom)[key.id] ?? "")
        : (draftWritten(get, key)?.words ?? ""),
    ),
  isEqual,
);

/** Writes a composer's words into its draft now. */
const commitWordsAtom = atom(
  null,
  (
    _get,
    set,
    {
      hasItems = false,
      key,
      words,
    }: { hasItems?: boolean; key: PromptDraftKey; words: string },
  ) => {
    switch (key.scope) {
      case "chat": {
        set(keepChatBoxAtom, { chatId: key.chatId, hasItems, words });
        return;
      }
      case "draft": {
        set(updateDraftAtom, {
          id: key.draftId,
          update: (draft) => ({ ...draft, words }),
        });
        return;
      }
      case "newChat": {
        set(keepNewChatBoxAtom, { tabId: key.tabId, words });
        return;
      }
      case "transient": {
        set(transientWordsAtom, (all) => withKept(all, key.id, words));
        return;
      }
    }
  },
);

/**
 * What a composer was typed into: written into its draft once the typing
 * settles. A transient composer's words are set at once, since main already
 * waits before writing what a window keeps to disk. `items` is what the
 * composer has besides its words, read as they are written.
 */
export const typedWordsAtom = atom(
  null,
  (
    _get,
    set,
    {
      items,
      key,
      words,
    }: {
      items?: RefObject<readonly unknown[]>;
      key: PromptDraftKey;
      words: string;
    },
  ) => {
    if (key.scope === "transient") {
      set(commitWordsAtom, { key, words });
      return;
    }
    settleWords(draftKeyString(key), () => {
      set(commitWordsAtom, {
        hasItems: (items?.current.length ?? 0) > 0,
        key,
        words,
      });
    });
  },
);

// The live composer for a draft, so an imperative write targets the right
// editor even with several prompt surfaces mounted across tabs.
const promptDraftRefFamily = atomFamily((_key: string) =>
  atom<null | PromptEditorRef>(null),
);

export function promptDraftRefAtom(key: PromptDraftKey) {
  return promptDraftRefFamily(draftKeyString(key));
}

/**
 * A composer going away lets go of its draft, unless another tab's composer
 * for the same draft has since become the live one: that one keeps it, so
 * words written into the draft still reach the editor the person is using.
 */
export const releasePromptDraftRefAtom = atom(
  null,
  (
    get,
    set,
    { editor, keyed }: { editor: null | PromptEditorRef; keyed: string },
  ) => {
    const ref = promptDraftRefFamily(keyed);
    if (get(ref) === editor) {
      set(ref, null);
    }
  },
);

/** Drop a transient draft so re-opening the surface starts from its prefill. */
export const removeTransientDraftAtom = atom(null, (_get, set, id: string) => {
  set(transientWordsAtom, (all) => withKept(all, id, undefined));
  storedWordsAtom.remove({ id, scope: "transient" });
  promptDraftRefFamily.remove(draftKeyString({ id, scope: "transient" }));
});

/**
 * What each new chat's composer had besides its words when it was last put
 * away, by draft id: the files and folders it was given, put back when the
 * draft comes up again. In memory only, since bytes do not belong in storage.
 */
export const draftSnapshotsAtom = atom<Record<string, PromptInputDraft>>({});

/**
 * Add something to a draft from outside the composer: a file path, a folder.
 *
 * It lands at the caret, so clicking "add to chat" mid-sentence puts the path
 * where the user is looking instead of at the end. The editor owns the document
 * and reports the result back through `onChange`, so there is nothing to write
 * here and nothing to wait a frame for.
 */
export const appendToPromptAtom = atom(
  null,
  (get, set, { key, update }: { key: PromptDraftKey; update: string }) => {
    const editor = get(promptDraftRefAtom(key));
    const text = update.trim();
    if (!editor) {
      // No composer mounted for the draft, so no caret to aim at: it goes on
      // the end of the stored words, which is what the composer is built from
      // when it comes back, once what was typed into it last is in them.
      flushWords(draftKeyString(key));
      const previous = get(storedWordsAtom(key)).trimEnd();
      set(commitWordsAtom, {
        key,
        words: (previous ? previous + " " : "") + text + " ",
      });
      return;
    }
    editor.focus();
    editor.insertText(text);
  },
);

/** Whether words end with the start of a message, whole. */
function endsWithStart(words: string, start: string): boolean {
  const written = words.trimEnd();
  const text = start.trim();
  return (
    written.endsWith(text) &&
    /^$|\s$/.test(written.slice(0, written.length - text.length))
  );
}

/**
 * Puts the start of a message a button hands over into a composer at its
 * caret, unless its words end with it, as they do when the button is pressed
 * again before anything is typed after it. The composer takes the caret
 * either way.
 */
export function startMessageIn(editor: PromptEditorRef, start: string) {
  editor.focus();
  if (endsWithStart(editor.getValue(), start)) {
    editor.moveCaretToEnd();
    return;
  }
  editor.insertText(start.trim());
}

/** {@link startMessageIn} for a draft, whether or not its composer is up. */
export const startMessageInPromptAtom = atom(
  null,
  (get, set, { key, start }: { key: PromptDraftKey; start: string }) => {
    const editor = get(promptDraftRefAtom(key));
    if (editor) {
      startMessageIn(editor, start);
      return;
    }
    flushWords(draftKeyString(key));
    if (!endsWithStart(get(storedWordsAtom(key)), start)) {
      set(appendToPromptAtom, { key, update: start });
    }
  },
);

/** What a take was spoken into: a composer, and the draft it was writing into as the take began. */
export interface SpokenInto {
  /** Absent for a composer writing into no draft yet. */
  draftId?: string;
  key: PromptDraftKey;
  /** When the take began: a draft its composer has made since is the take's too. */
  startedAt: number;
}

/** What a take beginning now in a composer is spoken into. */
export const spokenIntoAtom = atom(
  null,
  (get, _set, key: PromptDraftKey): SpokenInto => {
    // Words typed a moment before are the draft's by now, or make it.
    flushWords(draftKeyString(key));
    const draftId = draftWritten(get, key)?.id;
    return {
      ...(draftId === undefined ? {} : { draftId }),
      key,
      startedAt: Date.now(),
    };
  },
);

/**
 * Where a take's words go as they land: its composer, while that writes into
 * the draft it did as the take began, or one it has made since; else that
 * draft, wherever it is. With that draft gone, or none there yet, and the
 * composer writing into another by now or its tab closed, nowhere there is:
 * they need a draft of their own. A new chat sent since has them in its
 * chat's box.
 */
function placeOfTake(
  get: Getter,
  { draftId, key, startedAt }: SpokenInto,
): PromptDraftKey | undefined {
  if (key.scope === "draft" || key.scope === "transient") {
    return key;
  }
  const written = draftWritten(get, key);
  const inBox = written && !isOnItsWay(written) ? written : undefined;
  if (draftId !== undefined && inBox?.id !== draftId) {
    const spokenFor = get(draftsAtom).find((draft) => draft.id === draftId);
    if (spokenFor !== undefined && !isOnItsWay(spokenFor)) {
      return keyWriting(get, draftId);
    }
  }
  if (inBox !== undefined) {
    return inBox.id === draftId || inBox.createdAt >= startedAt
      ? key
      : undefined;
  }
  if (key.scope === "chat") {
    return key;
  }
  const screen = screenOfTab(key.tabId);
  if (screen?.kind === "chat") {
    return { chatId: screen.chat, scope: "chat" };
  }
  return screen?.kind === "inbox" ? key : undefined;
}

/** Whether a take's words would land in the composer it was spoken into, as it is now. */
export const landsInItsBoxAtom = atom(
  null,
  (get, _set, spoken: SpokenInto): boolean => {
    const place = placeOfTake(get, spoken);
    return (
      place !== undefined &&
      draftKeyString(place) === draftKeyString(spoken.key)
    );
  },
);

/** Where a take's words go as they land ({@link placeOfTake}), with a draft made for them where they need one. */
export const landingKeyAtom = atom(
  null,
  (get, set, spoken: SpokenInto): PromptDraftKey => {
    const place = placeOfTake(get, spoken);
    if (place !== undefined) {
      return place;
    }
    const { key } = spoken;
    const now = Date.now();
    const projectId =
      key.scope === "newChat"
        ? get(newChatBoxesAtom)[key.tabId]?.projectId
        : undefined;
    const draft: Draft = {
      ...(key.scope === "chat" && { chatId: key.chatId }),
      createdAt: now,
      id: ulid(),
      ...(projectId !== undefined && { projectId }),
      updatedAt: now,
      words: "",
    };
    // Kept, since no tab names it.
    void set(applyDraftOpsAtom, [
      { draft, type: "create" },
      { id: draft.id, type: "keep" },
    ]);
    return { draftId: draft.id, scope: "draft" };
  },
);

/** The composer writing into a draft: a new chat's, in the tab it is open in, or its own. */
function keyWriting(get: Getter, draftId: string): PromptDraftKey {
  const tab = Object.entries(get(newChatBoxesAtom)).find(
    ([, box]) => box?.draftId === draftId,
  );
  return tab
    ? { scope: "newChat", tabId: tab[0] }
    : { draftId, scope: "draft" };
}

/**
 * Dictated words for a draft: at the end, after a space on its last line,
 * whether or not its composer is still up. A composer that
 * went away while the words were being transcribed gets them in its stored
 * value, which is what it is built from when it comes back.
 */
export const appendDictationToPromptAtom = atom(
  null,
  (get, set, { key, text }: { key: PromptDraftKey; text: string }) => {
    const editor = get(promptDraftRefAtom(key));
    if (editor) {
      editor.appendDictation(text);
      return;
    }
    // Marked as dictated, as the composer marks them, so the model still
    // hears they were spoken once the draft comes back.
    flushWords(draftKeyString(key));
    set(commitWordsAtom, {
      key,
      words: appendDictatedText(
        get(storedWordsAtom(key)),
        dictatedToken(text.trim()),
      ),
    });
  },
);
