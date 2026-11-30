import { typedAddress } from "@/client/lib/typed-address";
import {
  applyBookmarkOps,
  type Bookmark,
  type BookmarkFolder,
  type BookmarkOp,
  type BookmarkPlace,
  type Bookmarks,
  keyOfPlace,
  orderAfter,
  orderBefore,
  OTHER_ROOT,
  placeOf,
  placeOfKey,
  siblingsIn,
} from "@/shared/bookmarks";
import { instrumentLinkOf } from "@instrument-org/shared";

/**
 * The address typed into a bookmark's editor as the bookmark keeps it: one
 * with a scheme as written, and a bare host the way the address field reads
 * it (`example.com/docs` is `https://example.com/docs`). Nothing for words
 * that are no address, which the editor will not save.
 */
export function addressOfTyped(typed: string): string | undefined {
  const words = typed.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(words) && URL.canParse(words)) {
    return words;
  }
  const address = typedAddress(words);
  return address?.kind === "page" ? address.url : undefined;
}

/** What the editor's Save changes: the name, the address, the place, and the folders made in it. */
export interface BookmarkEdit {
  /** The place picked, by its key (`placeOfKey`): a folder, a new one's included, All Bookmarks, or the bar without one. */
  folder: string | undefined;
  /** Folders New folder made in the editor, each in its place, kept only as it saves. */
  newFolders: readonly BookmarkFolder[];
  title: string;
  url: string;
}

/**
 * Where a bookmark filed now sorts among the others of its place: first
 * when it is loose in All Bookmarks, so the side panel lists it at the top
 * of what is kept there, and last on the bar or in a folder.
 */
function orderFiled(
  there: readonly { order: number }[],
  place: BookmarkPlace,
): number {
  return place.root === OTHER_ROOT && place.folder === undefined
    ? orderBefore(there)
    : orderAfter(there);
}

/**
 * The ops that make an edit so, as one batch: the new folders, each last in
 * its place, then the bookmark added (where `bookmark` is a new one, not kept
 * yet) or renamed, readdressed and moved to where a bookmark filed now goes
 * in the place picked (`orderFiled`). Only what changed has an op.
 */
export function bookmarkEditOps(
  state: Bookmarks,
  bookmark: Bookmark,
  edit: BookmarkEdit,
): BookmarkOp[] {
  const folderOps = newFolderOps(state, edit.newFolders);
  const withFolders = applyBookmarkOps(state, folderOps);
  const title = edit.title.trim();
  const kept = state.bookmarks.find((each) => each.id === bookmark.id);
  const place = placeOfKey(edit.folder);
  const filed = orderFiled(
    siblingsIn(withFolders, place.folder, place.root).filter(
      (each) => each.id !== bookmark.id,
    ),
    place,
  );
  if (!kept) {
    return [
      ...folderOps,
      {
        bookmark: {
          id: bookmark.id,
          order: filed,
          title,
          url: edit.url,
          ...place,
        },
        type: "add",
      },
    ];
  }
  const ops: BookmarkOp[] = [...folderOps];
  if (title !== kept.title) {
    ops.push({ id: kept.id, title, type: "rename" });
  }
  if (edit.url !== kept.url && edit.url !== "") {
    ops.push({ id: kept.id, type: "setUrl", url: edit.url });
  }
  if (edit.folder !== keyOfPlace(placeOf(state, kept))) {
    ops.push({ id: kept.id, order: filed, type: "move", ...place });
  }
  return ops;
}

/**
 * Folders made in an editor, each last in the place it was made in, a
 * folder made before it included; an empty name made "New folder".
 */
export function newFolderOps(
  state: Bookmarks,
  folders: readonly BookmarkFolder[],
): BookmarkOp[] {
  return folders.reduce<BookmarkOp[]>((ops, folder) => {
    const so = applyBookmarkOps(state, ops);
    return [
      ...ops,
      {
        folder: {
          ...folder,
          order: orderAfter(siblingsIn(so, folder.folder, folder.root)),
          title: folder.title.trim() || NEW_FOLDER_NAME,
        },
        type: "addFolder",
      },
    ];
  }, []);
}

/** What a folder is called until it is named, as a browser names one. */
export const NEW_FOLDER_NAME = "New folder";

/**
 * Where the address bar's star keeps a bookmark made now: in the place
 * picked last (`lastBookmarkFolderAtom`, by its key) while that is there,
 * and in All Bookmarks otherwise, first when loose in All Bookmarks and
 * last on the bar or in a folder (`orderFiled`).
 */
export function newBookmarkPlace(
  state: Bookmarks,
  lastFolder: string | null,
): BookmarkPlace & { order: number } {
  const picked = placeOfKey(lastFolder ?? undefined);
  const place: BookmarkPlace =
    lastFolder === null ||
    picked.root !== undefined ||
    state.folders.some((each) => each.id === picked.folder)
      ? picked
      : { root: OTHER_ROOT };
  return {
    order: orderFiled(siblingsIn(state, place.folder, place.root), place),
    ...place,
  };
}

/** The ops that take every bookmark of a chat away, however its address is spelled. */
export function removeChatBookmarkOps(
  state: Bookmarks,
  chat: string,
): BookmarkOp[] {
  return state.bookmarks
    .filter((bookmark) => {
      const link = instrumentLinkOf(bookmark.url);
      return link?.kind === "chat" && link.name === chat;
    })
    .map((bookmark) => ({ id: bookmark.id, type: "remove" }));
}
