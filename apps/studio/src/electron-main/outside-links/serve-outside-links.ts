import {
  getWorkspaceFeatures,
  keepsHistory,
} from "@/electron-main/stores/workspace/preferences";
import { getWorkspaceFolder } from "@/electron-main/lib/get-workspace-folder";
import { mainStoreFolders } from "@/electron-main/lib/main-place";
import { publisher } from "@/electron-main/rpc/publisher";
import { type OutsideLinkItem } from "@/shared/outside-links-list";
import { type DeviceId } from "@instrument-org/workspace/device";
import { openSyncedStore } from "@instrument-org/workspace/synced-stores";
import os from "node:os";

import { logger } from "../lib/electron-logger";
import { type AddedLink, createOutsideLinkStore } from "./outside-link-store";

/** How long until a list that could not be opened is tried again. */
const RETRY_MS = 60_000;

type LinkStore = ReturnType<typeof createOutsideLinkStore>;

let store: LinkStore | undefined;
let isOpening = false;

/** What was asked of the list before it was open, a link that launched the app above all. */
let waiting: ((opened: LinkStore) => void)[] = [];

/** Whether what links open is listed: only while the `outside_links` flag is on, and none before the workspace is there to say. */
export function listsOutsideLinks(): boolean {
  try {
    return getWorkspaceFeatures().outside_links === true;
  } catch {
    return false;
  }
}

/**
 * Whether a link that arrives now is added to the list. Not while the person
 * has Save history off, since the list is a record of what they opened.
 */
export function addsOutsideLinks(): boolean {
  return listsOutsideLinks() && keepsHistory();
}

/**
 * Opens the workspace's list while the flag is on, and as it is turned on.
 * With the flag off nothing of it is read or written.
 */
export async function openOutsideLinks(device: DeviceId): Promise<void> {
  publisher.subscribe("preferences.updated", () => {
    void open(device);
  });
  await open(device);
}

async function open(device: DeviceId): Promise<void> {
  if (store || isOpening || !listsOutsideLinks()) {
    return;
  }
  isOpening = true;
  try {
    const opened = createOutsideLinkStore({
      onChange: () => {
        publisher.publish("outsideLinks.updated", null);
      },
      places: { home: os.homedir(), workspace: getWorkspaceFolder() },
      store: await openSyncedStore({
        ...mainStoreFolders("outsidelinks"),
        device,
        domain: "outsidelinks",
        onError: (error) => {
          logger.warn(
            "Outside links: could not read another computer's changes",
            error,
          );
        },
      }),
    });
    store = opened;
    const asked = waiting;
    waiting = [];
    for (const ask of asked) {
      ask(opened);
    }
    // A window that asked before the list was open was answered with none.
    publisher.publish("outsideLinks.updated", null);
  } catch (error) {
    logger.error(
      "Outside links: could not open the list, and will try again",
      error,
    );
    setTimeout(() => void open(device), RETRY_MS).unref();
  } finally {
    isOpening = false;
  }
}

/** The list once it is open. */
function whenOpen(): Promise<LinkStore> {
  return store
    ? Promise.resolve(store)
    : new Promise((resolve) => {
        waiting.push(resolve);
      });
}

/** The list, newest first; none until it is open. */
export function outsideLinks(): OutsideLinkItem[] {
  return store?.list() ?? [];
}

/** Adds what one link named, once the list is open. */
export async function addOutsideLinks(
  links: readonly AddedLink[],
  topic?: string,
): Promise<void> {
  await (await whenOpen()).add(links, topic);
}

/** Takes one off the list, leaving what it names as it is. */
export async function removeOutsideLink(id: string): Promise<void> {
  await (await whenOpen()).remove(id);
}

/** Puts back what the last clearing of the list took. */
let undoClear: (() => Promise<void>) | undefined;

/**
 * Takes off the list what links opened from `since` on, or all of it. Nothing
 * while links are not listed. Where they are and the list could not be opened
 * it throws, so nobody is told the list was cleared.
 */
export async function clearOutsideLinks(since?: number): Promise<void> {
  if (!store) {
    if (listsOutsideLinks()) {
      throw new Error("The list of links is not open");
    }
    return;
  }
  undoClear = await store.clear(since);
}

/** Puts back what the last clearing took, once. */
export async function restoreOutsideLinks(): Promise<void> {
  const undo = undoClear;
  undoClear = undefined;
  await undo?.();
}

/** Follows the files and folders the app renamed or moved to where `where` says each went. Nothing while the list is not open. */
export async function moveOutsideLinks(
  where: (hostPath: string) => string,
): Promise<void> {
  await store?.move(where);
}
