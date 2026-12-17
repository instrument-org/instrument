/** The first window of a workspace. */
export const FIRST_APP_WINDOW_ID = "app";

const idsByContents = new Map<number, string>();

/**
 * The id an app window keeps its state under, by its web contents. Apart from
 * the windows themselves, since the kept state answers a window's preload
 * while it loads and is read by what builds the windows.
 */
export function appWindowIdOf(webContentsId: number): string | undefined {
  return idsByContents.get(webContentsId);
}

/** The ids of the app windows open now. */
export function openAppWindowIds(): Set<string> {
  return new Set(idsByContents.values());
}

export function nameAppWindow(webContentsId: number, windowId: string) {
  idsByContents.set(webContentsId, windowId);
}

export function forgetAppWindowName(webContentsId: number) {
  const windowId = idsByContents.get(webContentsId);
  if (windowId !== undefined) {
    spareIds.delete(windowId);
  }
  idsByContents.delete(webContentsId);
}

/** The ids of the spare windows: made ahead of a drag, holding none of the person's tabs until adopted. */
const spareIds = new Set<string>();

/** Whether an app window is a spare (`noteSpareAppWindow`). */
export function isSpareAppWindow(windowId: string): boolean {
  return spareIds.has(windowId);
}

export function noteSpareAppWindow(windowId: string, isSpare: boolean) {
  if (isSpare) {
    spareIds.add(windowId);
  } else {
    spareIds.delete(windowId);
  }
}

/**
 * The ids of the private windows this run made: windows of the private
 * session, whose tabs, groups and bounds are never written to disk
 * (`lib/private-session.ts`). Kept once the window has gone, so what still
 * names it then (a write on its way, a late read) never reaches the disk
 * either; a window id is never made twice.
 */
const privateIds = new Set<string>();

/** Whether an app window, open or gone, is a private window. */
export function isPrivateAppWindow(windowId: string): boolean {
  return privateIds.has(windowId);
}

/** Whether the app window of a web contents is a private window. */
export function isPrivateContents(webContentsId: number): boolean {
  const windowId = idsByContents.get(webContentsId);
  return windowId !== undefined && privateIds.has(windowId);
}

/** Whether any private window is open. */
export function anyPrivateAppWindow(): boolean {
  return [...idsByContents.values()].some((id) => privateIds.has(id));
}

export function notePrivateAppWindow(windowId: string) {
  privateIds.add(windowId);
}
