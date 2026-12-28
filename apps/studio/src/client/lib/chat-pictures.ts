import { type ChatId } from "@instrument-org/workspace/client";
import { useSyncExternalStore } from "react";

/**
 * The pictures each chat in this window draws, in the order it shows them,
 * and the one a tab beside the chat shows. A picture opened from a chat steps
 * through its chat's pictures (`useChatPictures`), and the chat marks the one
 * shown (`useIsChatPictureShown`) and brings it back into view when a step
 * lands on one scrolled away.
 *
 * A chat's pictures are those it has drawn, a reply's cards, the chips of a
 * sent message and an opened image step's alike (`useChatPicture`): those in
 * the turns it has loaded, of the versions of edited messages it shows.
 * Nothing is read to find more. Videos are not among them, since their arrows
 * seek.
 */
interface ChatPicture {
  /** Brings the card, or the row it was in, back into view in its transcript. */
  bringBackIntoView?: ((element: HTMLElement) => void) | undefined;
  chatId: ChatId;
  element: Element;
  hostPath: string;
}

/**
 * The pictures of a transcript row drawn as a box while its turn is far from
 * view (`FarRows`), whose cards are gone until it is drawn again: the row
 * keeps their place in the order.
 */
interface KeptRow {
  bringBackIntoView?: ((element: HTMLElement) => void) | undefined;
  chatId: ChatId;
  paths: string[];
}

/** A transcript's row, as `MessageScrollerItem` draws it. */
const ROW = "[data-message-scroller-item]";
/** On a row drawn as a box (`MessageScrollerItem`). */
const BOX = "data-placeholder";

const pictures = new Set<ChatPicture>();
const keptRows = new Map<Element, KeptRow>();
const shown = new Map<ChatId, string>();
/** The picture each chat's tab let go of in the work under way, for a step that shows another in its place. */
const letGo = new Map<ChatId, string>();
const listeners = new Set<() => void>();
let version = 0;
const NONE: readonly string[] = [];
const ordered = new Map<
  ChatId,
  { paths: readonly string[]; version: number }
>();

function changed() {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const byPlace = (a: { element: Element }, b: { element: Element }) =>
  a.element.compareDocumentPosition(b.element) &
  Node.DOCUMENT_POSITION_FOLLOWING
    ? -1
    : 1;

/**
 * A picture card a chat draws, until it goes. A card going as its row is
 * drawn as a box leaves its picture with the row: the row is marked a box
 * only after its cards go, so whether it was is read once the work under
 * way is done.
 */
export function registerChatPicture(picture: ChatPicture): () => void {
  pictures.add(picture);
  const row = picture.element.closest(ROW);
  if (row) {
    keptRows.delete(row);
  }
  changed();
  return () => {
    if (row?.isConnected && !keptRows.has(row)) {
      // Every card of the row is still in it as the first one goes.
      const inRow = [...pictures]
        .filter(
          (each) =>
            each.element.isConnected && each.element.closest(ROW) === row,
        )
        .sort(byPlace);
      keptRows.set(row, {
        bringBackIntoView: picture.bringBackIntoView,
        chatId: picture.chatId,
        paths: inRow.map((each) => each.hostPath),
      });
      queueMicrotask(() => {
        if (!row.isConnected || !row.hasAttribute(BOX)) {
          if (keptRows.delete(row)) {
            changed();
          }
        }
      });
    }
    pictures.delete(picture);
    changed();
  };
}

/**
 * The picture a tab beside the chat shows, until it shows another or goes.
 * One shown in place of another, as a step does, is brought back into view
 * in the chat when it was scrolled away.
 */
export function showChatPicture(chatId: ChatId, hostPath: string): () => void {
  const was = shown.get(chatId) ?? letGo.get(chatId);
  shown.set(chatId, hostPath);
  changed();
  if (was !== undefined && was !== hostPath) {
    bringBackIntoView(chatId, hostPath);
  }
  return () => {
    if (shown.get(chatId) === hostPath) {
      shown.delete(chatId);
      letGo.set(chatId, hostPath);
      queueMicrotask(() => {
        if (letGo.get(chatId) === hostPath) {
          letGo.delete(chatId);
        }
      });
      changed();
    }
  };
}

/** The chat's cards and boxed rows, in the order the chat shows them. */
function placesOf(chatId: ChatId) {
  const places: (KeptRow & { element: Element })[] = [];
  for (const picture of pictures) {
    if (picture.chatId === chatId && picture.element.isConnected) {
      places.push({ ...picture, paths: [picture.hostPath] });
    }
  }
  for (const [row, kept] of keptRows) {
    if (!row.isConnected) {
      keptRows.delete(row);
    } else if (kept.chatId === chatId) {
      places.push({ ...kept, element: row });
    }
  }
  return places.sort(byPlace);
}

function bringBackIntoView(chatId: ChatId, hostPath: string) {
  const place = placesOf(chatId).find((each) => each.paths.includes(hostPath));
  if (place?.element instanceof HTMLElement) {
    place.bringBackIntoView?.(place.element);
  }
}

/**
 * A chat's pictures by path, in the order the chat shows them, each once: a
 * picture a reply shows again keeps its first place.
 */
function picturesOf(chatId: ChatId): readonly string[] {
  const kept = ordered.get(chatId);
  if (kept?.version === version) {
    return kept.paths;
  }
  const paths = [...new Set(placesOf(chatId).flatMap((place) => place.paths))];
  // The same list while nothing in it moved, so a reader draws again only
  // when its pictures change.
  const isSame =
    kept !== undefined &&
    kept.paths.length === paths.length &&
    kept.paths.every((path, index) => path === paths[index]);
  const result = isSame ? kept.paths : paths;
  ordered.set(chatId, { paths: result, version });
  return result;
}

/** The pictures a chat in this window draws, in order; none for no chat. */
export function useChatPictures(chatId: ChatId | undefined): readonly string[] {
  return useSyncExternalStore(subscribe, () =>
    chatId === undefined ? NONE : picturesOf(chatId),
  );
}

/** Whether a tab beside the chat shows this picture of it. */
export function useIsChatPictureShown(
  chatId: ChatId | undefined,
  hostPath: string | undefined,
): boolean {
  return useSyncExternalStore(
    subscribe,
    () =>
      chatId !== undefined &&
      hostPath !== undefined &&
      shown.get(chatId) === hostPath,
  );
}
