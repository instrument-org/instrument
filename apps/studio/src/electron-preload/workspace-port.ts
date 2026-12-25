import {
  WORKSPACE_PORT_CHANNEL,
  WORKSPACE_PORT_WANTED,
} from "@/shared/workspace-port";

/** The preload's IPC, as far as handing over the workspace's ports needs it. */
type Ipc = {
  on(
    channel: string,
    listener: (
      event: { ports: readonly MessagePort[] },
      message: unknown,
    ) => void,
  ): unknown;
  send(channel: string, ...args: unknown[]): void;
};

/** The page's window, as far as handing over the workspace's ports needs it. */
type PageWindow = {
  addEventListener(
    type: "message",
    listener: (event: { data: unknown; source: unknown }) => void,
  ): void;
  postMessage(
    message: unknown,
    targetOrigin: string,
    transfer: MessagePort[],
  ): void;
};

/**
 * Hands the page each port main sends it to the workspace's host process,
 * and main's word that no run follows, with what main said
 * (`WindowPortMessage`), which carries `nonce`:
 * the one this preload gave the page, so the page can tell the preload's
 * handover from anything else posted to it. Main is asked once the page says
 * it listens (`WORKSPACE_PORT_WANTED`), and only by the page itself: a frame
 * inside it posting the same raises the event on this window with itself as
 * the source.
 */
export function forwardWorkspacePorts({
  ipc,
  nonce,
  window,
}: {
  ipc: Ipc;
  nonce: string;
  window: PageWindow;
}): void {
  ipc.on(WORKSPACE_PORT_CHANNEL.port, (event, message) => {
    window.postMessage(message, "*", [...event.ports]);
  });
  window.addEventListener("message", (event) => {
    if (event.source === window && event.data === WORKSPACE_PORT_WANTED) {
      ipc.send(WORKSPACE_PORT_CHANNEL.ask, nonce);
    }
  });
}
