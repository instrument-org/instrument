import { nameOnDisk } from "@instrument-org/shared";
import { fileLine } from "@/client/components/toast-leads";
import { osConventions } from "@/client/lib/utils";
import { stageIntoDraft, trashFromDraft } from "@/client/drafts/store";
import { base64Of, bytesOf } from "@/client/lib/read-file";
import { toast } from "@/client/lib/toast";
import {
  type Draft,
  type DraftAttachment,
  type DraftOp,
} from "@/shared/drafts";
import type { FileUpload } from "@instrument-org/workspace/client";
import { unique } from "radashi";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import { ulid } from "ulid";

import {
  type AttachedItem,
  type FileToCopy,
  type PromptInputRef,
} from "./prompt-input";

/**
 * The name at the end of a path this computer wrote, whichever way it
 * writes one. `node:path` is the main process's; a renderer has the path as
 * a string and nothing to read it with.
 */
function writtenName(at: string): string {
  return nameOnDisk(at);
}

/** Whether `at` is something inside `folder`, whichever way this computer writes a path. */
function isInside(folder: string, at: string): boolean {
  return at.startsWith(folder) && /^[/\\]./.test(at.slice(folder.length));
}

/**
 * Writes a copy of a file the box was given into its draft's folder, or a
 * temporary one with no draft. Main copies a file that is only lent itself,
 * so none of it comes through the window; one main may not read, or with no
 * place on disk, is read here.
 */
async function copyOf(
  item: FileToCopy,
  draftId: string | undefined,
): Promise<{ path: string; size: number }> {
  const asked = { draftId, itemId: item.id, name: item.name };
  const { file, from } = item.source;
  if (from !== undefined) {
    const copied = await stageIntoDraft({ ...asked, content: { path: from } });
    if (copied) {
      return copied;
    }
  }
  if (file === undefined) {
    throw new Error("The file can’t be read");
  }
  const written = await stageIntoDraft({
    ...asked,
    content: await bytesOf(file).catch((error: unknown) => {
      throw new UnreadableFile(error);
    }),
  });
  if (!written) {
    throw new Error("The file can’t be written");
  }
  return written;
}

/** A file the window could not read, as opposed to one main could not write. */
class UnreadableFile extends Error {
  constructor(cause: unknown) {
    super("The file can’t be read", { cause });
  }
}

/**
 * What a box holds besides its words, kept with its draft.
 *
 * A file or folder from disk is kept by its path. Bytes with no file behind
 * them (a pasted image, a long paste made a file) and a file that is only
 * lent (`isBorrowedPath`) are written into the draft's own folder as they
 * arrive and kept by that path, so they outlast a relaunch, and the one copy
 * in the draft's folder is the copy that goes to the chat when the draft is
 * sent. A send waits for that copy (`filesOf`). While main copies a file the
 * draft says so (`copying`), so a box that takes the draft up meanwhile has
 * the file as an item with the same id, whose ask joins the copy. A file that could not be read
 * leaves the box, which says so. A box with no draft of its own has them
 * written into a temporary folder. Taking an item out of the box takes it out
 * of the draft's folder too, to the Trash, since everything in the folder
 * goes with the message: a send waits for that (`whenRemoved`), and an item
 * that could not be moved is back in the box.
 */
export function useDraftStaging({
  apply = () => undefined,
  draftFor = () => undefined,
  input,
}: {
  /** Sends ops to the drafts: what the box was given or had taken out, each against the draft it was for. */
  apply?: (ops: DraftOp[]) => void;
  /**
   * The draft what the box holds belongs to. Made if there is not one yet
   * where `make` says so, which is when there is something to keep: a paste
   * is on disk the moment it arrives, so it needs a folder of its own before
   * the words have settled into a draft. None for a box that writes into no
   * draft.
   */
  draftFor?: (make: boolean) => string | undefined;
  /** The box, which an item that could not be moved to the Trash goes back in. */
  input: RefObject<null | Pick<PromptInputRef, "mergeItems">>;
}) {
  const staged = useRef(new Map<string, DraftAttachment | null>());
  /** What the box held when it last said. */
  const shown = useRef<AttachedItem[]>([]);
  /** Pastes still being written, by item id: each settles as its write has, and its move to the Trash where it was taken out. */
  const writing = useRef(new Map<string, Promise<void>>());
  /** Why each file that never got its copy did not, by item id, as said in a toast. */
  const unread = useRef(new Map<string, unknown>());
  /** The files a send is waiting for, by item id, once the box has let go of them. */
  const awaited = useRef(new Set<string>());
  /** Pastes taken out of the box before their write landed, by item id, with the draft they were for. */
  const takenOut = useRef(new Map<string, string>());
  /** The files whose copies are in the temporary folder, by item id. */
  const temporary = useRef(new Set<string>());
  /** What was taken out of the box and is on its way out of its draft's folder, with that draft. */
  const removing = useRef(new Map<Promise<void>, string>());
  // The draft the box writes into when a move answers, which may be another
  // than when it was asked for.
  const boxDraft = useRef(draftFor);
  useLayoutEffect(() => {
    boxDraft.current = draftFor;
  });

  const trash = async (draftId: string, item: DraftAttachment) => {
    try {
      await trashFromDraft({ draftId, path: item.path });
    } catch (error) {
      toast.error(`Couldn’t move the file to the ${osConventions().trash}`, {
        cause: error,
        line: fileLine({ path: item.path }),
      });
      if (boxDraft.current(false) === draftId) {
        input.current?.mergeItems({ added: [itemOf(item)], gone: [] });
      }
      throw error;
    }
  };

  const waitFor = (draftId: string, removed: Promise<void>) => {
    removing.current.set(removed, draftId);
    const settled = () => {
      removing.current.delete(removed);
    };
    removed.then(settled, settled);
  };

  const attach = (draftId: string, items: DraftAttachment[]) => {
    if (items.length > 0) {
      apply([{ at: Date.now(), id: draftId, items, type: "attach" }]);
    }
  };

  const detach = (draftId: string, paths: string[], copies: string[] = []) => {
    if (paths.length > 0 || copies.length > 0) {
      apply([{ at: Date.now(), copies, id: draftId, paths, type: "detach" }]);
    }
  };

  /** What of the box's items has a place on disk: a paste once its write has landed. */
  const keptOf = (items: AttachedItem[]) =>
    items.flatMap((item) => {
      if (item.type === "file" && "source" in item) {
        const written = staged.current.get(item.id);
        return written ? [written] : [];
      }
      return attachmentOf(item);
    });

  return {
    /**
     * The files of a send, each one the box had to copy as its copy, once
     * that is written. Fails where one could not be read, so a message never
     * goes without it. A paste whose write failed goes as its bytes.
     */
    filesOf: (
      files: (FileToCopy | FileUpload.Input)[] | undefined,
    ): Promise<FileUpload.Input[] | undefined> => {
      const sent = Promise.all(
        (files ?? []).map(async (file): Promise<FileUpload.Input> => {
          if (!("source" in file)) {
            return file;
          }
          awaited.current.add(file.id);
          await writing.current.get(file.id);
          awaited.current.delete(file.id);
          if (unread.current.has(file.id)) {
            throw new Error(`“${file.name}” can’t be read`, {
              cause: unread.current.get(file.id),
            });
          }
          const copy = staged.current.get(file.id);
          if (copy?.kind === "file") {
            return {
              // The name it was written under, which is numbered where the
              // folder already held one of that name. The check on the way
              // in reads the name off the path and refuses a send whose
              // name says otherwise.
              filename: writtenName(copy.path),
              mimeType: copy.mediaType,
              path: copy.path,
              size: copy.size,
              ...(temporary.current.has(file.id) && { temporary: true }),
            };
          }
          if (file.source.file === undefined) {
            throw new Error(`“${file.name}” has no copy`);
          }
          return {
            content: await base64Of(file.source.file),
            filename: file.name,
          };
        }),
      );
      // The send reads it once it is ready to go, which can be after it fails.
      sent.catch(() => undefined);
      return files === undefined ? Promise.resolve(undefined) : sent;
    },

    /** The draft the box writes into, made if there is none yet. */
    draftId: () => draftFor(true),

    /**
     * Everything the box holds now, with what has no file behind it written
     * one. What it gained or lost since it last said goes to its draft; a
     * paste goes once its write lands, to the draft it was pasted into.
     */
    keepItems: (items: AttachedItem[]) => {
      const draftId = draftFor(items.length > 0);
      const before = keptOf(shown.current);
      shown.current = items;
      for (const item of items) {
        if (
          item.type !== "file" ||
          !("source" in item) ||
          staged.current.has(item.id)
        ) {
          continue;
        }
        if (unread.current.has(item.id)) {
          // Put back in the box by a send that failed for it.
          input.current?.mergeItems({ added: [], gone: [item.id] });
          continue;
        }
        staged.current.set(item.id, null);
        if (draftId === undefined) {
          temporary.current.add(item.id);
        }
        const landed = copyOf(item, draftId).then(
          async ({ path, size }) => {
            const written: DraftAttachment = {
              kind: "file",
              mediaType: item.mimeType,
              name: item.name,
              path,
              size,
            };
            const outOf = takenOut.current.get(item.id);
            if (outOf !== undefined) {
              takenOut.current.delete(item.id);
              staged.current.delete(item.id);
              // Another box of the draft waiting on this copy may have given
              // it to the draft.
              detach(outOf, [path]);
              await trash(outOf, written);
              return;
            }
            staged.current.set(item.id, written);
            if (draftId !== undefined) {
              attach(draftId, [written]);
            }
          },
          (error: unknown) => {
            staged.current.delete(item.id);
            if (
              item.source.from === undefined &&
              !(error instanceof UnreadableFile)
            ) {
              // The box has the only copy.
              return;
            }
            const isHeld =
              shown.current.some((other) => other.id === item.id) ||
              awaited.current.has(item.id);
            if (takenOut.current.delete(item.id) || !isHeld) {
              return;
            }
            unread.current.set(item.id, error);
            toast.error("Couldn’t attach the file", {
              cause: error,
              line: fileLine({ path: item.name }),
            });
            input.current?.mergeItems({ added: [], gone: [item.id] });
          },
        );
        writing.current.set(item.id, landed);
        const settled = () => {
          writing.current.delete(item.id);
        };
        landed.then(settled, settled);
      }
      if (draftId === undefined) {
        return;
      }
      const now = keptOf(items);
      attach(
        draftId,
        now.filter((item) => !before.some((other) => other.path === item.path)),
      );
      detach(
        draftId,
        before.flatMap((item) =>
          now.some((other) => other.path === item.path) ? [] : [item.path],
        ),
      );
    },

    /**
     * The pastes written to a path whose file has left the draft's folder,
     * by their ids in the box, forgotten so a send no longer names that path.
     */
    forget: (path: string) => {
      const ids = [...staged.current].flatMap(([id, written]) =>
        written?.path === path ? [id] : [],
      );
      for (const id of ids) {
        staged.current.delete(id);
      }
      return ids;
    },

    /** Whether an item is a paste with no copy on disk nor one being written: its write failed. */
    isUnwritten: (item: AttachedItem) =>
      !("path" in item) && !staged.current.has(item.id),

    /** Whether a path is a paste this box wrote, which the box already shows by its bytes. */
    knows: (path: string) =>
      [...staged.current.values()].some((written) => written?.path === path),

    /**
     * An item the person took out of the box, out of the draft's folder too,
     * where it is in it: main moves it to the Trash and leaves a file the
     * draft names where it lies alone. A paste still being written is moved
     * once its write lands.
     */
    removeItem: (item: AttachedItem) => {
      const draftId = draftFor(false);
      if (draftId === undefined) {
        return;
      }
      const [onDisk] = attachmentOf(item);
      if (onDisk) {
        waitFor(draftId, trash(draftId, onDisk));
        return;
      }
      const written = staged.current.get(item.id);
      const landing = writing.current.get(item.id);
      if (written) {
        staged.current.delete(item.id);
        detach(draftId, [written.path]);
        waitFor(draftId, trash(draftId, written));
      } else if (landing) {
        takenOut.current.set(item.id, draftId);
        detach(draftId, [], [item.id]);
        waitFor(draftId, landing);
      }
    },

    /**
     * Answers once everything taken out of the box by now has left the
     * draft's folder, which goes with the message whole. Fails where one
     * could not be moved.
     */
    whenRemoved: (draftId: string): Promise<unknown> => {
      const removed = Promise.all(
        [...removing.current].flatMap(([move, of]) =>
          of === draftId ? [move] : [],
        ),
      );
      // The send reads it once it is ready to go, which can be after it fails.
      removed.catch(() => undefined);
      return removed;
    },
  };
}

/**
 * Keeps an open box in step with its draft: a file put into the draft's folder
 * from outside the app turns up in the box, and one taken out of it goes, a
 * paste the box shows by its bytes included, and so does a file elsewhere that
 * another box on the draft was given or let go of. As the box takes up a
 * draft, what the folder has that the box does not show is added, since a
 * box put back from where it was put away shows what it had then. After
 * that only changes count, so what the person took out stays out.
 *
 * A draft that goes while the box still shows what it had, sent from another
 * window or deleted, takes that out of the box, and puts it back should the
 * draft come back. A paste that could not be written stays: the box has the
 * only copy. A send from this box has emptied it by then.
 */
export function useFolderItems({
  draft,
  input,
  staging,
}: {
  draft: Draft | undefined;
  input: RefObject<null | Pick<PromptInputRef, "mergeItems" | "snapshot">>;
  /** The box's pastes: which path one was written to, which have none, and forgetting one whose file went. */
  staging: {
    forget: (path: string) => string[];
    isUnwritten: (item: AttachedItem) => boolean;
    knows: (path: string) => boolean;
  };
}) {
  const seen = useRef<{ id: string; paths: Set<string> } | undefined>(
    undefined,
  );
  /** The draft whose items left the box as it went. */
  const emptiedOf = useRef<string>(undefined);
  const inFolder = draft?.inFolder;
  const attached = draft?.attached;
  const folder = draft?.folder;
  const id = draft?.id;
  const follow = useEffectEvent(() => {
    const was = seen.current;
    // What is in the folder is main's to say, once it has said where that is.
    const elsewhere = (attached ?? []).filter(
      (item) => folder !== undefined && !isInside(folder, item.path),
    );
    const now = [...(inFolder ?? []), ...elsewhere];
    seen.current =
      id === undefined
        ? undefined
        : { id, paths: new Set(now.map((item) => item.path)) };
    if (id === undefined) {
      const held = (input.current?.snapshot().items ?? []).filter(
        (item) => !staging.isUnwritten(item),
      );
      if (was !== undefined && held.length > 0) {
        emptiedOf.current = was.id;
        input.current?.mergeItems({
          added: [],
          gone: held.map((item) => ("path" in item ? item.path : item.id)),
        });
      }
      return;
    }
    if (was === undefined || was.id !== id) {
      const box = input.current;
      if (box === null) {
        // Not seen yet: the next look, with the box there, starts over.
        seen.current = was;
        return;
      }
      if (emptiedOf.current === id) {
        emptiedOf.current = undefined;
        box.mergeItems({ added: itemsOf(draft), gone: [] });
        return;
      }
      // What a restore just handed the box is not in its snapshot until it
      // draws again, so what the draft records the box was given counts too:
      // a paste is recorded by the path it was written to.
      const held = box.snapshot().items;
      const recorded = new Set(
        (attached ?? []).flatMap((item) =>
          elsewhere.includes(item) ? [] : [item.path],
        ),
      );
      const missing = now.filter(
        (item) =>
          !staging.knows(item.path) &&
          !recorded.has(item.path) &&
          !held.some((other) =>
            "path" in other
              ? other.path === item.path
              : other.name === writtenName(item.path),
          ),
      );
      // A file that left the folder while the box was put away is no longer
      // there, so the box drops it, whatever it was put back with.
      const there = new Set(now.map((item) => item.path));
      const added = [...missing.map(itemOf), ...copyingOf(draft)];
      if (added.length > 0 || folder !== undefined) {
        box.mergeItems({
          added,
          gone: [],
          keep: (at) =>
            folder === undefined ||
            !isInside(folder, at) ||
            there.has(at) ||
            staging.knows(at),
        });
      }
      return;
    }
    const added = now.filter(
      (item) => !was.paths.has(item.path) && !staging.knows(item.path),
    );
    const gonePaths = [...was.paths].filter(
      (path) => !now.some((item) => item.path === path),
    );
    // A paste the box shows by its bytes goes by its id.
    const gone = [
      ...gonePaths,
      ...gonePaths.flatMap((path) => staging.forget(path)),
    ];
    if (added.length > 0 || gone.length > 0) {
      input.current?.mergeItems({ added: added.map(itemOf), gone });
    }
  });
  useEffect(() => {
    // Each time main reads the folder anew, or a box on the draft changes
    // what it was given; the staging and the box are read as they are then.
    follow();
  }, [attached, folder, id, inFolder]);
}

/**
 * What a draft holds, back in a composer, drawn by its icon until it is
 * given again: what its composer was given, whatever else its folder has, and
 * what is being copied there.
 */
export function itemsOf(draft: Draft | undefined): AttachedItem[] {
  return [
    ...unique(
      [...(draft?.attached ?? []), ...(draft?.inFolder ?? [])],
      (item) => item.path,
    ).map(itemOf),
    ...copyingOf(draft),
  ];
}

/**
 * The files being copied into a draft's folder as a composer has them, each
 * by the id its copy was asked for with, so asking again joins that copy.
 */
function copyingOf(draft: Draft | undefined): FileToCopy[] {
  return (draft?.copying ?? []).map(({ from, id, mediaType, name, size }) => ({
    id,
    mimeType: mediaType,
    name,
    size,
    source: { from },
    type: "file",
  }));
}

/**
 * What a box had at the press of send that the copy of its draft another
 * device sent did not, to go back in the box. A paste always goes back, to be
 * written again for the next message: its file is in the draft's folder here
 * whether or not the other device had it yet.
 */
export function unsentItems(
  items: AttachedItem[],
  sent: Draft,
): AttachedItem[] {
  const went = new Set(
    [...(sent.attached ?? []), ...(sent.inFolder ?? [])].map(
      (item) => item.path,
    ),
  );
  return items.flatMap((item): AttachedItem[] => {
    if ("path" in item) {
      return went.has(item.path) ? [] : [item];
    }
    return [{ ...item, id: ulid() }];
  });
}

/** A kept attachment back in a composer. */
function itemOf(attachment: DraftAttachment): AttachedItem {
  return attachment.kind === "folder"
    ? { id: ulid(), path: attachment.path, type: "folder" }
    : {
        id: ulid(),
        mimeType: attachment.mediaType,
        name: attachment.name,
        path: attachment.path,
        size: attachment.size,
        type: "file",
      };
}

/** What of an item in the composer is kept with the draft: its path, for one that has a place on disk. */
export function attachmentOf(item: AttachedItem): DraftAttachment[] {
  if (item.type === "folder") {
    return [{ kind: "folder", path: item.path }];
  }
  if (!("path" in item)) {
    return [];
  }
  const { mimeType, name, path, size } = item;
  return [{ kind: "file", mediaType: mimeType, name, path, size }];
}
