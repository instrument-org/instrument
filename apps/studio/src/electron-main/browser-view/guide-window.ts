import { type GuideWindow } from "./page-guides";
import { commandWindow } from "@/electron-main/windows/window-command";
import { type GuideStepStatus, type GuideSteps } from "@/shared/guides";
import { ChatIdSchema } from "@instrument-org/workspace/electron";
import { BrowserWindow, type WebContents } from "electron";

/** How long a window has to write a guide's request into a box before the guide hears it failed. */
const START_WAIT_MS = 30_000;

/** The requests windows have yet to answer, by request. */
const starting = new Map<string, (draft: null | string) => void>();

/** Where each chat a window has drawn stands, as a guide's step reads it. */
const statuses = new Map<string, GuideStepStatus>();

/** Who hears that chats' statuses changed: the guides, to tell their steps. */
let onStatuses: (() => void) | undefined;

let next = 0;

/** The window that embeds a guide's guest. */
function windowOf(guest: WebContents): BrowserWindow {
  const host = guest.hostWebContents;
  const window =
    host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null;
  if (!window) {
    throw new Error("The guide is in no window");
  }
  return window;
}

/** The guides' window: commands to the window that holds each guide's tab. */
export const guideWindow: GuideWindow = {
  open(entry, guest, url) {
    commandWindow(windowOf(guest), {
      tabId: entry.targetId,
      type: "guideOpen",
      url,
    });
  },
  start(entry, guest, { chat, draft, isAgain, waitingElsewhere, words }) {
    const window = windowOf(guest);
    next += 1;
    const requestId = String(next);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        starting.delete(requestId);
        reject(new Error("The window did not write the request"));
      }, START_WAIT_MS);
      starting.set(requestId, (written) => {
        clearTimeout(timer);
        starting.delete(requestId);
        if (written) {
          resolve(written);
        } else {
          reject(new Error("The window did not write the request"));
        }
      });
      commandWindow(window, {
        ...(chat ? { chat: ChatIdSchema.parse(chat) } : {}),
        ...(draft ? { draft } : {}),
        isAgain,
        requestId,
        tabId: entry.targetId,
        type: "guideStart",
        waitingElsewhere,
        words,
      });
    });
  },
  takeOut(guest, drafts) {
    commandWindow(windowOf(guest), {
      drafts: [...drafts],
      type: "guideTakeOut",
    });
  },
  statusOf(chats) {
    const steps: GuideSteps = {};
    for (const chat of chats) {
      const status = statuses.get(chat);
      if (status) {
        steps[chat] = { chat, status };
      }
    }
    return steps;
  },
  watch(listener) {
    onStatuses = listener;
  },
};

/** A window's answer to a `guideStart` command: the draft the request is in, or null when it wrote none. */
export function guideStarted(requestId: string, draft: null | string) {
  starting.get(requestId)?.(draft);
}

/** A window's word on where its chats stand, each as a guide's step reads it. */
export function noteGuideChatStatuses(
  changed: Readonly<Record<string, GuideStepStatus>>,
) {
  let isChanged = false;
  for (const [chat, status] of Object.entries(changed)) {
    if (statuses.get(chat) !== status) {
      statuses.set(chat, status);
      isChanged = true;
    }
  }
  if (isChanged) {
    onStatuses?.();
  }
}
