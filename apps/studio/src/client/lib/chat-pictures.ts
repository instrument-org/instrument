import { type ChatId } from "@instrument-org/workspace/client";
import { useSyncExternalStore } from "react";

/**
 * The pictures each chat in this window draws, in the order it shows them,
 * and the one a tab beside the chat shows. A picture opened from a chat steps
 * through its chat's pictures (`useChatPictures`), and the chat marks the one
 * shown (`useIsChatPictureShown`).
 *
 * A chat's pictures are the cards it has drawn: those in the turns it has
 * loaded, of the versions of edited messages it shows. Nothing is read to
 * find more. Videos are not among them, since their arrows seek.
 */
interface ChatPicture {
  chatId: ChatId;
  element: Element;
  hostPath: string;
}

const pictures = new Set<ChatPicture>();
const shown = new Map<ChatId, string>();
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

/** A picture card a chat draws, until it goes. */
export function registerChatPicture(picture: ChatPicture): () => void {
  pictures.add(picture);
  changed();
  return () => {
    pictures.delete(picture);
    changed();
  };
}

/** The picture a tab beside the chat shows, until it shows another or goes. */
export function showChatPicture(chatId: ChatId, hostPath: string): () => void {
  shown.set(chatId, hostPath);
  changed();
  return () => {
    if (shown.get(chatId) === hostPath) {
      shown.delete(chatId);
      changed();
    }
  };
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
  const inChat = [...pictures]
    .filter(
      (picture) => picture.chatId === chatId && picture.element.isConnected,
    )
    .sort((a, b) =>
      a.element.compareDocumentPosition(b.element) &
      Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1,
    );
  const paths = [...new Set(inChat.map((picture) => picture.hostPath))];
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
  hostPath: string,
): boolean {
  return useSyncExternalStore(
    subscribe,
    () => chatId !== undefined && shown.get(chatId) === hostPath,
  );
}
