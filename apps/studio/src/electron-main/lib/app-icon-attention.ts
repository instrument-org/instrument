import { logger } from "@/electron-main/lib/electron-logger";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import { type Ask } from "@instrument-org/workspace/chats";
import { type ChatId } from "@instrument-org/workspace/schemas";
import { app, BrowserWindow, nativeImage, type NativeImage } from "electron";

import { cardToAnswer } from "./agent-completion-notifications";
import { followHost } from "./follow-host";
import { hostClient } from "./workspace-host-client";

/**
 * The app icon's part in telling the person a chat is stuck on them. While
 * no window of the app is in front, each card this computer has to answer
 * (a permission card, a `choose` question, a pick) bounces the icon in the
 * Dock once, or flashes the window's taskbar button elsewhere. And while any
 * chat waits on such a card, the icon wears a badge: their count in the
 * Dock, a dot over the taskbar button on Windows. Linux desktops draw no
 * badge Electron can reach, so there it only flashes.
 *
 * Only a card raised since the app started counts. One already up at
 * launch was left from an earlier run, often weeks old and never to be
 * answered; the chat still shows it, but it does not need the person now.
 */

/**
 * Which chats wait on a card this computer can answer, raised at or after
 * `since`, by the card each waits on, and which cards have already had the
 * icon's attention.
 */
export function createWaitingChats({ since }: { since: number }) {
  const waiting = new Map<ChatId, string>();
  const seen = new Set<string>();
  return {
    get count() {
      return waiting.size;
    },
    /** The chats waiting on a card now. */
    ids() {
      return [...waiting.keys()];
    },
    /**
     * Notes the card a chat waits on now, none once it waits on nothing or
     * only on a card raised before `since`: true when it is a card not
     * noted before, which calls for attention.
     */
    note(id: ChatId, card: { askedAt: Date; id: string } | undefined) {
      if (card === undefined || card.askedAt.getTime() < since) {
        waiting.delete(id);
        return false;
      }
      waiting.set(id, card.id);
      if (seen.has(card.id)) {
        return false;
      }
      seen.add(card.id);
      return true;
    },
  };
}

export function startAppIconAttention({
  appWindow,
}: {
  /** The app window last in front, whose taskbar button flashes. */
  appWindow: () => BrowserWindow | null;
}) {
  if (!["darwin", "linux", "win32"].includes(process.platform)) {
    return;
  }
  const preferences = getWorkspacePreferences();
  const since = Date.now();
  const chats = createWaitingChats({ since });

  const showBadge = () => {
    const count = preferences.get("appIconBadge") ? chats.count : 0;
    if (process.platform === "darwin") {
      app.setBadgeCount(count);
    } else if (process.platform === "win32") {
      for (const window of BrowserWindow.getAllWindows()) {
        badgeTaskbarButton(window, count);
      }
    }
  };

  const callForAttention = () => {
    if (
      !preferences.get("appIconBounce") ||
      BrowserWindow.getFocusedWindow() !== null
    ) {
      return;
    }
    if (process.platform === "darwin") {
      app.dock?.bounce("informational");
    } else {
      appWindow()?.flashFrame(true);
    }
  };

  /**
   * Chats whose cards could not be read, as when the run died under the
   * read: they stand as they were until the next run reads them.
   */
  const unread = new Set<ChatId>();

  /** Notes the card each chat waits on now, read in one call to the host. */
  const readChats = async (ids: ChatId[]) => {
    let raised: { asks: Ask[]; chatId: ChatId }[];
    try {
      raised = await hostClient().internal.chats.asksRaisedSince({
        chatIds: ids,
        since,
      });
    } catch (error) {
      logger
        .scope("appIconAttention")
        .warn("Failed to read the chats' cards", error);
      for (const id of ids) {
        unread.add(id);
      }
      return;
    }
    for (const id of ids) {
      unread.delete(id);
    }
    const asksOf = new Map(raised.map(({ asks, chatId }) => [chatId, asks]));
    for (const id of ids) {
      // A chat that can't be read, a removed one among them, waits on nothing.
      if (chats.note(id, cardToAnswer(asksOf.get(id) ?? []))) {
        callForAttention();
      }
    }
  };

  followHost(
    (host, signal) =>
      host.internal.events.recordChanges(
        {
          // A card and its answers are session records; a question is in
          // the transcript, written once its call is.
          kinds: ["messages", "session", "removed"],
          live: false,
        },
        { signal },
      ),
    {
      each: async (batch) => {
        await readChats([...new Set(batch.map((change) => change.id))]);
        showBadge();
      },
      // A card answered while none was open, between two runs of the
      // workspace's host process, was heard by nothing: the chats that wait,
      // and those whose read failed, are read again once the changes are
      // heard.
      opened: () => {
        const waiting = [...new Set([...chats.ids(), ...unread])];
        if (waiting.length > 0) {
          void readChats(waiting).then(showBadge);
        }
      },
      what: "the chats' records for the app icon",
    },
  );

  preferences.onDidChange("appIconBadge", showBadge);
  if (process.platform !== "darwin") {
    app.on("browser-window-focus", (_event, window) => {
      window.flashFrame(false);
    });
  }
  if (process.platform === "win32") {
    app.on("browser-window-created", (_event, window) => {
      badgeTaskbarButton(
        window,
        preferences.get("appIconBadge") ? chats.count : 0,
      );
    });
  }
}

/** Puts the dot over a window's taskbar button while chats wait, and takes it off after. */
function badgeTaskbarButton(window: BrowserWindow, count: number) {
  if (window.isDestroyed()) {
    return;
  }
  window.setOverlayIcon(
    count > 0 ? badgeDot() : null,
    count === 0
      ? ""
      : count === 1
        ? "1 chat needs you"
        : `${count} chats need you`,
  );
}

let dot: NativeImage | undefined;

/**
 * A red dot for the taskbar's overlay, which takes an image rather than a
 * count: 16 points, drawn at 1x and 2x.
 */
function badgeDot(): NativeImage {
  if (dot === undefined) {
    dot = nativeImage.createEmpty();
    for (const scaleFactor of [1, 2]) {
      const size = 16 * scaleFactor;
      dot.addRepresentation({
        buffer: dotBitmap(size),
        height: size,
        scaleFactor,
        width: size,
      });
    }
  }
  return dot;
}

/** A filled red circle, its edge smoothed, as the BGRA bitmap `nativeImage` takes. */
function dotBitmap(size: number): Buffer {
  const pixels = Buffer.alloc(size * size * 4);
  const center = size / 2;
  const radius = size / 2 - 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      const alpha = Math.min(1, Math.max(0, radius - distance + 0.5));
      const at = (y * size + x) * 4;
      // Premultiplied, as a bitmap with alpha is on Windows.
      pixels[at] = Math.round(0x3b * alpha);
      pixels[at + 1] = Math.round(0x30 * alpha);
      pixels[at + 2] = Math.round(0xe5 * alpha);
      pixels[at + 3] = Math.round(255 * alpha);
    }
  }
  return pixels;
}
