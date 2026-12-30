import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";

import { AGENT_BROWSER_SOCKET_DIR } from "./agent-browser";

/** Longest a command is waited for, as the CLI itself waits. */
const ANSWER_TIMEOUT_MS = 30_000;

/** Sends one line and reads one: undefined when nothing listens, and empty when it was sent and not answered. */
export async function askDaemon({
  request,
  sessionName,
  signal,
}: {
  request: object;
  sessionName: string;
  signal: AbortSignal | undefined;
}): Promise<string | undefined> {
  const bounded = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(ANSWER_TIMEOUT_MS),
  ]);
  const address = await daemonAddress(sessionName);
  if (address === undefined) {
    return undefined;
  }
  if (bounded.aborted) {
    return "";
  }
  return new Promise((resolve) => {
    const socket = net.connect(address);
    let connected = false;
    let answer = "";
    const settle = (line: string | undefined) => {
      bounded.removeEventListener("abort", giveUp);
      socket.destroy();
      resolve(line);
    };
    const giveUp = () => {
      settle("");
    };
    bounded.addEventListener("abort", giveUp, { once: true });
    socket.setEncoding("utf8");
    socket.once("connect", () => {
      connected = true;
      // An id of its own: the daemon refuses one it has seen hang a tab.
      socket.write(`${JSON.stringify({ id: randomUUID(), ...request })}\n`);
    });
    socket.on("data", (chunk: string) => {
      answer += chunk;
      if (chunk.includes("\n")) {
        settle(answer.slice(0, answer.indexOf("\n")));
      }
    });
    const lost = () => {
      settle(connected ? "" : undefined);
    };
    socket.once("error", lost);
    socket.once("close", lost);
  });
}

/** Where a session's daemon listens: a socket, or on Windows the loopback port it wrote down. */
async function daemonAddress(
  sessionName: string,
): Promise<net.NetConnectOpts | undefined> {
  const file = path.join(AGENT_BROWSER_SOCKET_DIR, sessionName);
  if (process.platform !== "win32") {
    return { path: `${file}.sock` };
  }
  // oxlint-disable-next-line studio/no-read-error-as-missing -- Nothing writes it back, and with no port the CLI runs the command.
  const written = await fs.readFile(`${file}.port`, "utf8").catch(() => "");
  const port = Number(written);
  return port > 0 ? { host: "127.0.0.1", port } : undefined;
}
