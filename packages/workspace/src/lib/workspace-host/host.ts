import { toWireError } from "../bash-worker/protocol";
import {
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HostPing,
  type HostResponse,
  HostRequestSchema,
} from "./protocol";

/** What the host uses of an Electron `MessagePortMain`. */
export interface HostPort {
  close(): void;
  on(event: "close", listener: () => void): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: HostResponse): void;
  start(): void;
}

/**
 * Answers the requests that come over one port: `hello` first, carrying the
 * nonce the port was granted with, this protocol's version and the host's
 * own `build`, then the rest. `ping` is answered at once with what `ping` reads, and `start` once
 * `onStart` settles, the first time only. A request that does not parse is dropped, as one from
 * another build might be.
 */
export function serveHostPort(
  port: HostPort,
  {
    build,
    loadedAt,
    nonce,
    onClose,
    onShutdown,
    onStart,
    pid,
    ping,
    processStartedAt,
    run,
  }: {
    /** The host's own build, which `hello` has to carry. */
    build: string;
    /** When the host's script began, which `hello` answers. */
    loadedAt: number;
    nonce: string;
    /** The client's end went away. */
    onClose: () => void;
    /** Called once the answer to `shutdown` is sent. */
    onShutdown: () => void;
    /** Starts the workspace, on the first `start`. */
    onStart: () => Promise<void>;
    pid: number;
    /** How the host has been since the ping before, which `ping` answers. */
    ping: () => HostPing;
    /** When the host's process started, which `hello` answers. */
    processStartedAt: number;
    /** The run this host was started as, which `hello` answers. */
    run: number;
  },
): void {
  let greeted = false;
  let started = false;
  const fail = (
    id: number | string,
    code: number,
    message: string,
  ): HostResponse => ({ error: { code, message }, id, jsonrpc: "2.0" });
  port.on("message", ({ data }) => {
    const parsed = HostRequestSchema.safeParse(data);
    if (!parsed.success) {
      return;
    }
    const request = parsed.data;
    if (request.method === "hello") {
      const {
        build: callerBuild,
        nonce: asked,
        protocolVersion,
      } = request.params;
      if (asked !== nonce) {
        port.postMessage(
          fail(
            request.id,
            HOST_ERROR.badNonce,
            "This port was not granted to that client",
          ),
        );
        return;
      }
      if (protocolVersion !== HOST_PROTOCOL_VERSION) {
        port.postMessage(
          fail(
            request.id,
            HOST_ERROR.protocolMismatch,
            `The host speaks protocol ${HOST_PROTOCOL_VERSION}, not ${protocolVersion}`,
          ),
        );
        return;
      }
      if (callerBuild !== build) {
        port.postMessage(
          fail(
            request.id,
            HOST_ERROR.buildMismatch,
            `The host is build ${build}, not ${callerBuild}`,
          ),
        );
        return;
      }
      greeted = true;
      port.postMessage({
        id: request.id,
        jsonrpc: "2.0",
        result: {
          build,
          loadedAt,
          nonce,
          pid,
          processStartedAt,
          protocolVersion: HOST_PROTOCOL_VERSION,
          run,
        },
      });
      return;
    }
    if (!greeted) {
      port.postMessage(
        fail(request.id, HOST_ERROR.helloFirst, "Call hello first"),
      );
      return;
    }
    const { id } = request;
    if (request.method === "ping") {
      port.postMessage({ id, jsonrpc: "2.0", result: ping() });
      return;
    }
    if (request.method === "start") {
      if (started) {
        port.postMessage(
          fail(id, HOST_ERROR.startedAlready, "The workspace was started"),
        );
        return;
      }
      started = true;
      onStart().then(
        () => {
          port.postMessage({ id, jsonrpc: "2.0", result: null });
        },
        (error: unknown) => {
          port.postMessage({
            error: {
              code: HOST_ERROR.startFailed,
              data: toWireError(error),
              message: "The workspace did not start",
            },
            id,
            jsonrpc: "2.0",
          });
        },
      );
      return;
    }
    port.postMessage({ id, jsonrpc: "2.0", result: null });
    onShutdown();
  });
  port.on("close", onClose);
  port.start();
}

/**
 * Ends this process once the main process that started it is gone, checked
 * every `intervalMs`, so a main process that crashed or was killed leaves no
 * host behind. Gone is the pid no longer answering a signal check, or, on
 * macOS and Linux, this process having been handed to another parent, which
 * happens the moment its parent ends and is not fooled by the pid being
 * given to a new process. A timer of this process's own, so a main thread
 * stuck in a loop does not hold it up.
 */
export function watchParent({
  exit,
  intervalMs,
  parentPid,
  parentOf = () => process.ppid,
  isAlive = processAnswers,
}: {
  exit: () => void;
  intervalMs: number;
  isAlive?: (pid: number) => boolean;
  parentPid: number;
  parentOf?: () => number;
}): () => void {
  const timer = setInterval(() => {
    const reparented = process.platform !== "win32" && parentOf() !== parentPid;
    if (reparented || !isAlive(parentPid)) {
      clearInterval(timer);
      exit();
    }
  }, intervalMs);
  // The port keeps the process up while main is there; this timer alone
  // must not.
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}

function processAnswers(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: there, and someone else's.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
