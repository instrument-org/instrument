/**
 * The window that started the update check the person asked for, by its web
 * contents, so only that window follows the check in a toast. Undefined when
 * no window asked: a check from a window with no app around it, or a release
 * channel switch, whose check Settings shows itself.
 */
let asker: number | undefined;

export function noteUpdateAsker(webContentsId: number | undefined) {
  asker = webContentsId;
}

export function isUpdateAsker(webContentsId: number) {
  return asker === webContentsId;
}
