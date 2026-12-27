import { countCall } from "@/client/lib/calls-in-flight";
import { captureException } from "@/client/lib/capture-exception";
import { RPCLink } from "@orpc/client/message-port";

const { port1: clientPort, port2: serverPort } = new MessageChannel();

window.postMessage("start-orpc-client", "*", [serverPort]);

/** The window's port to the main process, which its client for main (`main-client.ts`) and its joined one (`client.ts`) both call over. */
export const mainLink = new RPCLink({
  interceptors: [countCall],
  port: clientPort,
});

clientPort.start();

// The port closes under a page still open only when the main process's end
// went away without it, which leaves every request unanswered from then on:
// the page loads again for a port of its own, and reports it from there
// (`reportClosedRPCPort`), since nothing can be sent over this one. Once a
// minute at most, so a port that closes again at once leaves the failure on
// screen rather than a window reloading forever.
const RELOADED_FOR_PORT_KEY = "rpc.reloadedForClosedPort";
/** Set across the reload for the page that loads to report. */
export const CLOSED_PORT_TO_REPORT_KEY = "rpc.closedPortToReport";
const RELOAD_SPACING_MS = 60_000;
clientPort.addEventListener("close", () => {
  const last = Number(sessionStorage.getItem(RELOADED_FOR_PORT_KEY));
  if (Date.now() - last <= RELOAD_SPACING_MS) {
    captureException(
      new Error(
        "The window’s RPC port closed again within a minute of a reload",
      ),
    );
    return;
  }
  sessionStorage.setItem(RELOADED_FOR_PORT_KEY, String(Date.now()));
  sessionStorage.setItem(CLOSED_PORT_TO_REPORT_KEY, "1");
  location.reload();
});
