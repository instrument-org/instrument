import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { onTestFinished } from "vitest";

import { AGENT_BROWSER_SOCKET_DIR } from "../../lib/agent-browser";

/**
 * Listens where agent-browser's daemon does for a session, until the test
 * ends, and hands each request to `answer`, which writes its line or not.
 */
export async function daemonAnswering(
  sessionName: string,
  answer: (request: Record<string, unknown>, socket: net.Socket) => void,
): Promise<void> {
  await fs.mkdir(AGENT_BROWSER_SOCKET_DIR, { recursive: true });
  const file = path.join(AGENT_BROWSER_SOCKET_DIR, sessionName);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8").on("data", (line: string) => {
      answer(JSON.parse(line) as Record<string, unknown>, socket); // One line is one request, sent whole.
    });
  });
  const onWindows = process.platform === "win32";
  await new Promise<void>((resolve) => {
    if (onWindows) {
      server.listen(0, "127.0.0.1", resolve);
    } else {
      server.listen(`${file}.sock`, resolve);
    }
  });
  onTestFinished(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(`${file}.port`, { force: true });
  });
  const address = server.address();
  if (onWindows && typeof address === "object" && address !== null) {
    await fs.writeFile(`${file}.port`, String(address.port));
  }
}
