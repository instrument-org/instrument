import { type AckedSnapshot, type OpBatch } from "./op-batch";
import { type ChatId } from "@instrument-org/workspace/client";

/**
 * The drafts every window shows, and the one way they change.
 *
 * The main process owns them (`electron-main/drafts/draft-store.ts`): it is
 * the only writer of `.instrument/drafts/`, and it takes in what another device or a file
 * manager changes there. A window changes a draft by sending a {@link DraftOp}
 * and shows the drafts as main last said they were, with the ops it has sent
 * since applied over them, so its own changes show at once and a change from
 * elsewhere never undoes one still on its way. Both sides apply ops with
 * {@link applyDraftOps}, which is what makes the two agree.
 */

/** A file or folder on this computer picked to go with a draft, by its path. */
export interface ChosenItem {
  kind: "file" | "folder";
  path: string;
}

/**
 * One thing besides the words that goes with a draft's message, as its chip
 * shows it: a file or folder by its path, another chat, or something with
 * an address of its own (a web page, an app's front). Its file writes each
 * as a line of `context`.
 */
export type DraftContextItem =
  | ChosenItem
  | { chat: ChatId; kind: "chat" }
  | { kind: "link"; url: string };

/**
 * A file or folder given to a draft's composer, by its path on disk: what of
 * the composer outlasts the app. Bytes pasted in with no file behind them
 * are written to the draft's own folder first, and kept by that path.
 */
export type DraftAttachment =
  | {
      kind: "file";
      mediaType: string;
      name: string;
      path: string;
      size: number;
    }
  | { kind: "folder"; path: string };

/**
 * One place in a file the person marked for Instrument and moved into a
 * draft: the file by its path on this computer, where in it as a reader
 * would say it ("lines 12-14"), what is there, and what they typed for it.
 */
export interface DraftAsk {
  /** What the surface knows about the place that its text alone does not say: that a script makes it, say. */
  context?: string;
  createdAt: number;
  /** The words or source at that place, trimmed; nothing for a whole file. */
  excerpt?: string;
  id: string;
  /** What the person typed for it, which may be nothing. */
  instruction: string;
  path: string;
  /** Where in the file: "lines 12-14", "Heading · line 40", "page 3", "whole file". */
  target: string;
}

/**
 * A draft: a chat not yet started, or a reply waiting in a chat. The two are
 * told apart by `chatId`, which a reply has from the moment it is made and a
 * new chat's draft never has.
 *
 * A new chat's draft belongs to the tab writing it, whose address names it
 * (`/chats?draft=<id>`); a reply belongs to its chat's box. What its composer
 * has besides the words is kept in memory beside it, and the part of that
 * with a place on disk in `attached`. `context` is what else the person chose
 * to go with the message, each a chip: a file or folder by its path, another
 * chat, a page by its address. What is up beside the draft's tab goes only
 * as the message is sent.
 */
export interface Draft {
  /**
   * The places marked in files and moved into the draft with "Add to chat"
   * or "Add to new chat", which go with its message as its asks. Its file
   * writes them as `asks`, so they come back with the draft after a relaunch.
   */
  asks?: DraftAsk[];
  /** What the composer was given that has a place on disk, so it comes back after a relaunch. */
  attached?: DraftAttachment[];
  /**
   * The chat a reply is for. A chat may have several, ready to be sent one
   * after another. Absent on a draft that opens a chat of its own.
   */
  chatId?: ChatId;
  /**
   * What the person chose to go with the message besides the words: the
   * files and folders the draft was opened on by name, and the chats they
   * added. Changed only by the person, so a chip taken off stays off.
   */
  context?: DraftContextItem[];
  /**
   * The files main is copying into the draft's folder, each `attached` once
   * its copy is whole. Main's alone, as `inFolder` is, and in memory only,
   * since a quit ends the copy. A composer shows each as what it was given.
   */
  copying?: DraftCopy[];
  createdAt: number;
  /** Where the draft's folder is, once it has one. Main's alone, as `inFolder` is. */
  folder?: string;
  id: string;
  /**
   * What the draft's folder has that goes with the message, as main last
   * read the folder: everything in it but the draft's own file and the
   * system's clutter, whoever put it there. Main's alone, so a window never
   * changes it; a composer shows what turns up here and drops what goes.
   */
  inFolder?: DraftAttachment[];
  /**
   * The words the app put in the draft as it made it (a link's, a button's,
   * Getting started's), until the person makes the draft theirs. See
   * {@link isUntouched}.
   */
  prefilled?: string;
  projectId?: string;
  /**
   * Where the draft's send stands, one stage at a time; none while it is
   * being written. See {@link DraftSend}.
   */
  send?: DraftSend;
  updatedAt: number;
  words: string;
}

/**
 * Where a draft's send stands. A draft goes through these in order, and back
 * to none where its send fails or its message is taken back:
 *
 * - `asked`: another device asked this one (`device`, by its id) to send it
 *   as soon as it has it, a reply left on a phone (`send-asked-drafts.ts`).
 *   Its file's `send`.
 * - `sending`: claimed for `chatId`, its message not yet written. Its file's
 *   `sending`, so a launch after a crash knows where to look for the message,
 *   and `sender`, the computer sending it (`device`), so a launch on another
 *   one leaves it to that computer while its message may still be syncing.
 * - `sent`: the message (`messageId`) is in the chat and not yet answered.
 *   Its file's `sending` and `sent`. The draft is kept, folder and all, so a
 *   Stop before any answer can put it back as it was (`release`); once the
 *   turn its message started ends with the message still there, it is
 *   finished (`finish`).
 *
 * A draft `sending` or `sent` is on its way ({@link isOnItsWay}): neither a
 * reply waiting nor a draft to list, but the message about to arrive or
 * already shown in its chat.
 */
export type DraftSend =
  | { device: string; stage: "asked" }
  | { chatId: ChatId; device?: string; stage: "sending" }
  | { chatId: ChatId; device?: string; messageId: string; stage: "sent" };

/** A file on its way into a draft's folder. */
export interface DraftCopy {
  /** The file it is a copy of. */
  from: string;
  /** The composer's own id for it, which `stage` was asked with. */
  id: string;
  mediaType: string;
  name: string;
  size: number;
}

/** What of a draft's folder its message carried, by path: files, and folders innermost first. */
export interface DraftCarried {
  files: string[];
  folders: string[];
}

/** The fields an update may set; the draft's identity, its send and its folder are not among them. */
type DraftFields = Omit<
  Draft,
  "copying" | "createdAt" | "folder" | "id" | "inFolder" | "prefilled" | "send"
>;

/**
 * One change to the drafts. Each names the draft it changes and carries
 * everything it needs, the time included, so applying it here and in main
 * comes to the same draft.
 */
export type DraftOp =
  /**
   * Given to the draft's composer, each by its path: added to `attached`
   * where the draft does not have that path yet, and stamped with `at` when
   * that adds anything.
   */
  | { at: number; id: string; items: DraftAttachment[]; type: "attach" }
  /** A draft made, with an id the window minted. Ignored where the id is taken. */
  | { draft: Draft; type: "create" }
  /**
   * Taken out of the draft's composer: those paths out of `attached`, and
   * the items in `copies` out of `copying`, stamped with `at` when one was
   * there.
   */
  | {
      at: number;
      copies?: string[];
      id: string;
      paths: string[];
      type: "detach";
    }
  /**
   * Pointed at the chat it is about to be sent into, with the words it is
   * sent with: `sending`. `device` is the computer sending it, which main
   * fills in. Ignored for a draft already on its way ({@link claimTook}).
   */
  | {
      at: number;
      chatId: ChatId;
      device?: string;
      id: string;
      type: "claim";
      words: string;
    }
  /**
   * Its message is written (`messageId`): `sent`. `carried` is what of its
   * folder the message took, for main to take out once the draft finishes.
   */
  | {
      carried?: DraftCarried;
      id: string;
      messageId: string;
      type: "sent";
    }
  /**
   * The turn its message started ended with the message still in its chat,
   * so the draft is gone and stays gone.
   */
  | { id: string; type: "finish" }
  /** Opened by the person from Drafts, so it is never thrown away as one a closed tab left. */
  | { id: string; type: "keep" }
  /** Thrown away, or emptied by hand: gone, with what was pasted into it. */
  | { id: string; type: "remove" }
  /**
   * The draft is the person's again, as it was before the press: a send that
   * failed, a message taken back, or another device's ask dropped.
   */
  | { id: string; type: "release" }
  /**
   * Fields set and fields cleared, stamped with when unless `at` is left out,
   * which leaves the draft as new as it was. Ignored for a draft that is gone.
   */
  | {
      at?: number;
      id: string;
      set: Partial<DraftFields>;
      type: "update";
      unset?: OptionalField[];
    };

/** The fields a draft can be without, which are the ones an update can clear. */
type OptionalField = {
  [K in keyof DraftFields]-?: undefined extends DraftFields[K] ? K : never;
}[keyof DraftFields];

/** Main's drafts as a window receives them, with the last op it applied from each window. */
export interface DraftsSnapshot extends AckedSnapshot {
  /** Every draft, oldest first. */
  drafts: Draft[];
  /**
   * Set while main has not yet read the drafts folder, when `drafts` says
   * nothing of what is there: before the workspace opens, and while its
   * first read is under way.
   */
  loading?: true;
  /**
   * The drafts another device asked this computer to send that it let go of
   * unsent (too old, something it couldn't send, a send that failed) since
   * the app started, while they are still waiting: what a window says was
   * not sent from the phone. Kept in main's memory only.
   */
  unsentAsks?: string[];
}

/** A batch of draft ops from one window (`OpBatch`). */
export type DraftOpBatch = OpBatch<DraftOp>;

/**
 * The IPC channels between a window and main's drafts: `load` is the
 * preload's synchronous read as the window loads, `apply` a batch of ops,
 * `stage` bytes pasted into a draft, `trash` a file taken out of a draft's
 * folder, and `changed` main telling every window what the drafts are now.
 */
export const DRAFTS_CHANNEL = {
  apply: "drafts:apply",
  changed: "drafts:changed",
  load: "drafts:load",
  stage: "drafts:stage",
  trash: "drafts:trash",
} as const;

/** What `trash` is given: a file or folder in one draft's folder, by its path. */
export interface DraftTrashRequest {
  draftId: string;
  path: string;
}

/**
 * What `unstage` is given: a file the app itself wrote into one draft's
 * folder, by its name there and the hash of its bytes as written.
 */
export interface DraftUnstageRequest {
  draftId: string;
  name: string;
  sha256: string;
}

/** What `stage` is given: bytes with no file behind them, or a file to copy, for one draft. */
export interface DraftStageRequest {
  content: Uint8Array | { path: string };
  draftId: string;
  itemId: string;
  name: string;
}

/** What a window asks `stage` for: the same, or with no draft, from a box that writes into none. */
export type WindowStageRequest = Omit<DraftStageRequest, "draftId"> & {
  draftId: string | undefined;
};

/** A window's side of main's drafts, as the preload hands it over. */
export interface DraftsBridge {
  /** Sends a batch, answered once main has applied it and written it through. */
  apply: (batch: DraftOpBatch) => Promise<void>;
  /** The drafts as the window loaded. */
  initial: DraftsSnapshot;
  /** Every change main makes, from any window or from disk; returns the stop. */
  onChange: (listener: (snapshot: DraftsSnapshot) => void) => () => void;
  /**
   * Writes pasted bytes, or a copy of a file, into the draft's own folder,
   * or a temporary one with no draft; answers where. Null where main may not
   * read the file, which the window then reads itself.
   */
  stage: (
    request: WindowStageRequest,
  ) => Promise<{ path: string; size: number } | null>;
  /** Moves something in the draft's folder to the Trash; nothing for a path outside it. */
  trash: (request: DraftTrashRequest) => Promise<void>;
}

/** Applies ops in order. A draft not changed keeps its object, so a list can tell what changed. */
export function applyDraftOps(drafts: Draft[], ops: DraftOp[]): Draft[] {
  return ops.reduce(applyDraftOp, drafts);
}

function applyDraftOp(drafts: Draft[], op: DraftOp): Draft[] {
  switch (op.type) {
    case "attach": {
      return changeDraft(drafts, op.id, (draft) => {
        const had = draft.attached ?? [];
        const added = op.items.filter(
          (item) => !had.some((other) => other.path === item.path),
        );
        return added.length === 0
          ? draft
          : {
              ...draft,
              attached: [...had, ...added],
              updatedAt: stampOf(draft, op.at),
            };
      });
    }
    case "create": {
      return drafts.some((draft) => draft.id === op.draft.id)
        ? drafts
        : [...drafts, withoutCopies(op.draft)];
    }
    case "claim": {
      // A draft already on its way, here or from another device, keeps the
      // send it has: one draft is one message.
      return changeDraft(drafts, op.id, (draft) =>
        isOnItsWay(draft)
          ? draft
          : {
              ...asTheirs(draft),
              send: {
                chatId: op.chatId,
                ...(op.device === undefined ? {} : { device: op.device }),
                stage: "sending",
              },
              updatedAt: op.at,
              words: op.words,
            },
      );
    }
    case "sent": {
      return changeDraft(drafts, op.id, (draft) =>
        draft.send?.stage === "sending"
          ? {
              ...draft,
              send: {
                chatId: draft.send.chatId,
                ...(draft.send.device === undefined
                  ? {}
                  : { device: draft.send.device }),
                messageId: op.messageId,
                stage: "sent",
              },
            }
          : draft,
      );
    }
    case "detach": {
      return changeDraft(drafts, op.id, (draft) => {
        const had = draft.attached ?? [];
        const kept = had.filter((item) => !op.paths.includes(item.path));
        const left = withoutCopies(draft, op.copies ?? []);
        if (kept.length === had.length && left === draft) {
          return draft;
        }
        const { attached: _was, ...rest } = left;
        return {
          ...rest,
          ...(kept.length > 0 ? { attached: kept } : {}),
          updatedAt: stampOf(draft, op.at),
        };
      });
    }
    case "keep": {
      return drafts;
    }
    case "release": {
      return changeDraft(drafts, op.id, ({ send: _send, ...draft }) => draft);
    }
    case "finish":
    case "remove": {
      return drafts.some((draft) => draft.id === op.id)
        ? drafts.filter((draft) => draft.id !== op.id)
        : drafts;
    }
    case "update": {
      return changeDraft(drafts, op.id, (draft) => {
        // Words are compared; any other field changed is the person's doing.
        const isWordsOnly = [...Object.keys(op.set), ...(op.unset ?? [])].every(
          (key) => key === "words",
        );
        const next: Draft = {
          ...(isWordsOnly ? draft : asTheirs(draft)),
          ...op.set,
          ...(op.at === undefined ? {} : { updatedAt: stampOf(draft, op.at) }),
        };
        for (const key of op.unset ?? []) {
          delete next[key];
        }
        return next;
      });
    }
  }
}

/**
 * When a draft changed at `at` is stamped: one on its way keeps its claim's
 * stamp, which is what its sender knows the claim by ({@link claimTook}), as
 * a paste's write can land after the press.
 */
function stampOf(draft: Draft, at: number): number {
  return isOnItsWay(draft) ? draft.updatedAt : at;
}

/** The draft with no copy under way, or none of those in `ids`; the same object where it has none. */
export function withoutCopies(draft: Draft, ids?: readonly string[]): Draft {
  const { copying = [], ...rest } = draft;
  const kept = ids ? copying.filter(({ id }) => !ids.includes(id)) : [];
  if (kept.length === copying.length) {
    return draft;
  }
  return kept.length > 0 ? { ...rest, copying: kept } : rest;
}

/** The draft as one the person has made theirs, whatever words it was made with. */
function asTheirs({ prefilled: _prefilled, ...draft }: Draft): Draft {
  return draft;
}

function changeDraft(
  drafts: Draft[],
  id: string,
  change: (draft: Draft) => Draft,
): Draft[] {
  return drafts.map((draft) => (draft.id === id ? change(draft) : draft));
}

/**
 * The update that turns `from` into `to`, field by field, or nothing where
 * they agree: what a change worked out against the whole draft is sent as,
 * so it touches only what it changed and a change from elsewhere to another
 * field stands.
 */
export function draftUpdateOf(
  from: Draft,
  to: Draft,
  /** When, to stamp the draft with; null leaves it as new as it was. */
  at: null | number,
): Extract<DraftOp, { type: "update" }> | undefined {
  const set: Record<string, unknown> = {};
  const unset: OptionalField[] = [];
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const key of keys) {
    if (!isField(key)) {
      continue;
    }
    const after = to[key];
    if (after === undefined) {
      if (from[key] !== undefined && isOptionalField(key)) {
        unset.push(key);
      }
    } else if (JSON.stringify(from[key]) !== JSON.stringify(after)) {
      set[key] = after;
    }
  }
  if (Object.keys(set).length === 0 && unset.length === 0) {
    return undefined;
  }
  return {
    ...(at === null ? {} : { at }),
    id: from.id,
    // Each value is the one `to` has under that key.
    set: set as Partial<DraftFields>,
    type: "update",
    ...(unset.length > 0 ? { unset } : {}),
  };
}

/** The keys an update may carry: every key but the draft's identity, its send, its folder, and its stamp. */
function isField(key: string): key is keyof DraftFields {
  return (
    key !== "copying" &&
    key !== "createdAt" &&
    key !== "id" &&
    key !== "folder" &&
    key !== "inFolder" &&
    key !== "prefilled" &&
    key !== "send" &&
    key !== "updatedAt"
  );
}

function isOptionalField(key: keyof DraftFields): key is OptionalField {
  return key !== "words";
}

/** Whether a draft has anything in it worth keeping: words, something attached, in its folder, being copied there or named in `context`, or an ask. */
export function holdsSomething(draft: Draft): boolean {
  return (
    draft.words.trim() !== "" ||
    (draft.attached ?? []).length > 0 ||
    (draft.inFolder ?? []).length > 0 ||
    (draft.copying ?? []).length > 0 ||
    (draft.context ?? []).length > 0 ||
    (draft.asks ?? []).length > 0
  );
}

/**
 * Whether a draft has nothing worth keeping: no words, nothing attached,
 * nothing named in `context`, no project the person picked, and no tab in
 * its group. Such a draft is thrown away when its window closes or its box
 * is emptied, wherever it is written, so one opened and left leaves nothing
 * in Drafts. `words` is the box's own, which the record follows a beat behind.
 */
export function isLeftEmpty(
  draft: Draft,
  { hasTabs, words = draft.words }: { hasTabs: boolean; words?: string },
): boolean {
  return (
    words.trim() === "" &&
    !holdsSomething({ ...draft, words: "" }) &&
    draft.projectId === undefined &&
    !hasTabs
  );
}

/**
 * Whether a draft is only the words the app made it with, which the person
 * neither changed, added to nor sent: nothing of theirs is lost with it.
 */
export function isUntouched(draft: Draft): boolean {
  return (
    draft.prefilled !== undefined &&
    draft.prefilled === draft.words &&
    draft.chatId === undefined &&
    draft.send === undefined &&
    !holdsSomething({ ...draft, words: "" })
  );
}

/** Whether a draft is on its way: claimed for a chat, or its message already there. */
export function isOnItsWay(draft: Draft): boolean {
  return draft.send?.stage === "sending" || draft.send?.stage === "sent";
}

/**
 * Whether a claim stamped `at` for `chatId` is the one a draft is on its way
 * with: a claim of a draft already on its way elsewhere leaves it as it was,
 * so the sender reads this once the claim is applied before writing anything.
 */
export function claimTook(
  draft: Draft | undefined,
  { at, chatId }: { at: number; chatId: ChatId },
): boolean {
  return (
    draft?.send?.stage === "sending" &&
    draft.send.chatId === chatId &&
    draft.updatedAt === at
  );
}

/** A chat's replies waiting, the ones on their way left out. */
export function repliesOf(drafts: Draft[], chatId: ChatId): Draft[] {
  return drafts.filter(
    (draft) => draft.chatId === chatId && !isOnItsWay(draft),
  );
}
