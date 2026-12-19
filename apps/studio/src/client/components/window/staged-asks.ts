import {
  type PromptDraftKey,
  promptDraftRefAtom,
} from "@/client/atoms/prompt-value";
// Asks staged on files in this window: the places the person marked for
// Instrument, held in memory until a composer sends them, with the hooks each
// surface uses to stage, list, move and reveal them.
import { type ChatId } from "@instrument-org/workspace/client";
import { draftsAtom, updateDraftAtom } from "@/client/drafts/store";
import { type Draft, type DraftAsk, isOnItsWay } from "@/shared/drafts";
import {
  atom,
  type SetStateAction,
  useAtomValue,
  useSetAtom,
  useStore,
} from "jotai";
import { useContext, useEffect, useRef } from "react";

import { groupOnScreenAtom, useTabsAtom } from "./window-tabs";

import { WindowContext } from "./context";
import { segmentsOf } from "@/shared/window/host-path";
import {
  besideOf,
  chatOfTab,
  chatUpIn,
  draftUpIn,
  isNewChatTab,
  type WindowTabs,
} from "@/shared/window/tab-model";

/** The composer a staged ask was moved into: a chat's, or a draft's. */
export type AskDestination =
  | { draftId: string; kind: "draft" }
  | { chatId: ChatId; kind: "chat" };

/**
 * One place in a file the person marked for Instrument, waiting to be sent:
 * the file, where in it as a reader would say it, what is there, and what
 * they typed for it. It waits on its file's Ask until moved into a composer,
 * where it is a pill until that composer sends. One moved into a new chat's
 * draft is kept with the draft, so it comes back with it after a quit and
 * shows in every window; the rest are held in memory for the window alone.
 */
export interface StagedAsk extends DraftAsk {
  /** The composer it was moved into; absent while it waits on its file's Ask. */
  destination?: AskDestination;
}

/** The longest excerpt carried with an ask; past it the excerpt is cut, since the agent reads the file itself. */
const EXCERPT_MAX = 1500;

/** The asks this window holds in memory: waiting on their files, or moved into a chat's composer. */
const heldAsksAtom = atom<StagedAsk[]>([]);

/**
 * Every staged ask, oldest first: the window's own (`heldAsksAtom`), and
 * those moved into a draft, read from the draft and written into it. A
 * draft on its way has sent its asks, which come back with it if its
 * message is taken back.
 */
export const stagedAsksAtom = atom(
  (get) =>
    [
      ...get(heldAsksAtom),
      ...get(draftsAtom)
        .filter((draft) => !isOnItsWay(draft))
        .flatMap(asksMovedInto),
    ].toSorted((one, other) => one.createdAt - other.createdAt),
  (get, set, update: SetStateAction<StagedAsk[]>) => {
    const before = get(stagedAsksAtom);
    const next = typeof update === "function" ? update(before) : update;
    set(
      heldAsksAtom,
      next.filter((ask) => ask.destination?.kind !== "draft"),
    );
    const draftOf = (ask: StagedAsk) =>
      ask.destination?.kind === "draft" ? ask.destination.draftId : undefined;
    const touched = new Set(
      [...before, ...next].flatMap((ask) => draftOf(ask) ?? []),
    );
    for (const id of touched) {
      const asks = next.flatMap((ask): DraftAsk[] => {
        if (draftOf(ask) !== id) {
          return [];
        }
        const { destination: _moved, ...kept } = ask;
        return [kept];
      });
      set(updateDraftAtom, {
        id,
        update: ({ asks: _was, ...draft }) =>
          asks.length > 0 ? { ...draft, asks } : draft,
      });
    }
  },
);

/** The asks kept with a draft, as staged asks moved into it. */
function asksMovedInto(draft: Draft): StagedAsk[] {
  return (draft.asks ?? []).map((ask) => ({
    ...ask,
    destination: { draftId: draft.id, kind: "draft" },
  }));
}

/** The file whose Ask has its list of waiting asks open, if any: a pin on a page opens it too. */
export const askTrayAtom = atom<null | string>(null);

/** Staged asks as a person counts them: "1 comment", "3 comments". */
export function commentCount(count: number) {
  return count === 1 ? "1 comment" : `${count} comments`;
}

/** A file's name, from its path. */
export function fileNameOf(path: string) {
  return segmentsOf(path).at(-1) ?? path;
}

/** Lines as a reader says them: "line 3", "lines 3-5". */
export function linesLabel([first, last]: [number, number]) {
  return first === last ? `line ${first}` : `lines ${first}-${last}`;
}

/** Each of a file's asks with the number its marker wears, 1 up. */
export function numbered(asks: readonly StagedAsk[]) {
  const counts = new Map<string, number>();
  return asks.map((ask) => {
    const n = (counts.get(ask.path) ?? 0) + 1;
    counts.set(ask.path, n);
    return { ask, n };
  });
}

/** The asks moved into a composer, which it shows as pills and sends. */
export function useComposerAsks(destination: AskDestination) {
  const asks = useAtomValue(stagedAsksAtom);
  return asks.filter((ask) => isFor(ask, destination));
}

/** A file's staged asks, oldest first, wherever they wait: their order is their number. */
export function useFileAsks(path: string | undefined) {
  const asks = useAtomValue(stagedAsksAtom);
  return path === undefined ? [] : asks.filter((ask) => ask.path === path);
}

/** Stages an ask, returning its id: the one given, for a surface that names its own, or a new one. */
export function useStageAsk() {
  const setAsks = useSetAtom(stagedAsksAtom);
  return (ask: Omit<StagedAsk, "createdAt" | "id"> & { id?: string }) => {
    const id = ask.id ?? crypto.randomUUID();
    setAsks((current) => [
      ...current,
      {
        ...ask,
        createdAt: Date.now(),
        id,
        ...(ask.excerpt ? { excerpt: clipExcerpt(ask.excerpt) } : {}),
      },
    ]);
    return id;
  };
}

/** Changing what an ask says, moving asks into a composer and back, and taking them away. */
export function useStagedAskActions() {
  const setAsks = useSetAtom(stagedAsksAtom);
  return {
    moveTo: (ids: readonly string[], destination: AskDestination) => {
      setAsks((current) =>
        current.map((ask) =>
          ids.includes(ask.id) ? { ...ask, destination } : ask,
        ),
      );
    },
    remove: (ids: readonly string[]) => {
      setAsks((current) => current.filter((ask) => !ids.includes(ask.id)));
    },
    /** Puts what was moved into a composer back on its files' Ask, for a composer thrown away. */
    returnTo: (destination: AskDestination) => {
      setAsks((current) =>
        current.map((ask) => {
          if (!isFor(ask, destination)) {
            return ask;
          }
          const { destination: _moved, ...waiting } = ask;
          return waiting;
        }),
      );
    },
    setInstruction: (id: string, instruction: string) => {
      setAsks((current) =>
        current.map((ask) => (ask.id === id ? { ...ask, instruction } : ask)),
      );
    },
  };
}

/** An excerpt cut to what an ask carries. */
function clipExcerpt(text: string) {
  const trimmed = text.trim();
  return trimmed.length > EXCERPT_MAX
    ? `${trimmed.slice(0, EXCERPT_MAX)}…`
    : trimmed;
}

/** Whether an ask was moved into this composer. */
function isFor(ask: StagedAsk, destination: AskDestination) {
  const at = ask.destination;
  return destination.kind === "draft"
    ? at?.kind === "draft" && at.draftId === destination.draftId
    : at?.kind === "chat" && at.chatId === destination.chatId;
}

/**
 * The surfaces that can bring an ask's place into view, by file: the editor
 * or viewer showing the file registers itself while it is up.
 */
const revealers = new Map<string, (id: string) => void>();

/** Brings an ask's place into view in the file's editor, when the file is on screen. */
export function revealAsk(ask: StagedAsk) {
  revealers.get(ask.path)?.(ask.id);
}

/** Registers how a surface brings one of its file's asks into view, for as long as it is up. */
export function useAskRevealer(
  path: string | undefined,
  reveal: ((id: string) => void) | null,
) {
  const latest = useRef(reveal);
  useEffect(() => {
    latest.current = reveal;
  });
  const isOn = reveal !== null;
  useEffect(() => {
    if (path === undefined || !isOn) {
      return;
    }
    const run = (id: string) => {
      latest.current?.(id);
    };
    revealers.set(path, run);
    return () => {
      if (revealers.get(path) === run) {
        revealers.delete(path);
      }
    };
  }, [path, isOn]);
}

/**
 * Moving a file's waiting asks into a composer, as pills: the chat beside
 * the file when one is up, else the new chat written in beside it, otherwise
 * a new draft (or, inside a draft window, that draft), opened beside the
 * file's tab (`from`). What the button that does it says, and whether there
 * is anywhere to move them at all.
 */
export function useMoveAsks(from?: string) {
  const appWindow = useContext(WindowContext);
  const store = useStore();
  const beside = useComposerBeside();
  const { moveTo } = useStagedAskActions();
  const canMove = beside !== undefined || appWindow?.moveAsksToDraft;
  return {
    canMove: Boolean(canMove),
    /** The button's words for `count` comments: "Add 3 comments to chat". */
    label: (count: number) =>
      `Add ${commentCount(count)} to ${beside?.destination.kind === "chat" ? "chat" : "new chat"}`,
    move: (ids: string[]) => {
      if (beside === undefined) {
        appWindow?.moveAsksToDraft?.(ids, { from });
        return;
      }
      moveTo(ids, beside.destination);
      const editor = store.get(promptDraftRefAtom(beside.box));
      editor?.focus();
      editor?.moveCaretToEnd();
    },
  };
}

/**
 * The composer up in the group on screen that takes what a file's Ask
 * moves: a chat's, else a new chat's written in. With neither, a new draft
 * takes it.
 */
function useComposerBeside():
  | undefined
  | { box: PromptDraftKey; destination: AskDestination } {
  const group = useAtomValue(groupOnScreenAtom);
  const state = useAtomValue(useTabsAtom());
  if (group === undefined) {
    return undefined;
  }
  const chatId = chatUpIn(state, group);
  if (chatId !== undefined) {
    return {
      box: { chatId, scope: "chat" },
      destination: { chatId, kind: "chat" },
    };
  }
  const draft = draftUpIn(state, group);
  return draft === undefined
    ? undefined
    : {
        box: { scope: "newChat", tabId: draft.tabId },
        destination: { draftId: draft.draftId, kind: "draft" },
      };
}

/**
 * The box up across from a group's tab, which a line a button on that tab
 * hands over goes into: a chat's reply box, or a new chat's. None beside
 * anything else, or in a group of one side.
 */
export function composerBeside(
  state: WindowTabs,
  tabId: string,
): PromptDraftKey | undefined {
  const beside = besideOf(state, tabId);
  if (beside === undefined) {
    return undefined;
  }
  const chatId = chatOfTab(beside);
  if (chatId !== undefined) {
    return { chatId, scope: "chat" };
  }
  return isNewChatTab(beside)
    ? { scope: "newChat", tabId: beside.id }
    : undefined;
}
