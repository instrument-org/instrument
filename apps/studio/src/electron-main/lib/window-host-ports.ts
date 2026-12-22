/**
 * Gives each window a port straight to the workspace's host process, and
 * again on each run (C1-window-ports): one end to the host, granted as
 * `window` with the window's `webContents` id, the other to the page.
 * Nothing yet: windows reach the workspace through main.
 */
export function startWindowHostPorts(): void {}
