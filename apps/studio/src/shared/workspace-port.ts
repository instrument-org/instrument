/**
 * How a window's page reaches the workspace in its host process, when this
 * launch runs it there (the Developer flag Workspace Process): main makes the
 * window with `WORKSPACE_PORT_ARGUMENT`, so its preload knows before the
 * page's first call where `workspace.*` calls go. The page posts
 * `WORKSPACE_PORT_WANTED` once it listens for a port, the preload asks main
 * on `WORKSPACE_PORT_CHANNEL.ask` with the nonce it gave the page, and main
 * sends a port on `WORKSPACE_PORT_CHANNEL.port` for each run of the host,
 * which the preload hands the page with `window.postMessage`.
 */
export const WORKSPACE_PORT_ARGUMENT = "--workspacePort";

export const WORKSPACE_PORT_CHANNEL = {
  ask: "workspace-port:ask",
  port: "workspace-port:port",
} as const;

export const WORKSPACE_PORT_WANTED = "workspace-port-wanted";
