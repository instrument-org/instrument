import { connect } from "node:net";

/**
 * Connects from the main process to a local address a page could not reach,
 * so macOS asks about Local Network access for the app itself. macOS lets
 * the browser's connections through only on the app's own answer, while a
 * page's refused connection asks for the network helper, whose Allow
 * changes nothing. A connection made here asks for the app. Tries until one
 * goes through or `waitMs` passes, so a person who answers Allow has the
 * page reloaded for them.
 */
export function reachLocalAddress(
  url: string,
  { intervalMs = 1000, waitMs = 60_000 } = {},
): Promise<boolean> {
  const parsed = URL.parse(url);
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) {
    return Promise.resolve(false);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
  const key = `${host}:${port}`;
  const running = reaching.get(key);
  if (running) {
    return running;
  }
  const attempt = keepTrying(host, port, intervalMs, waitMs).finally(() => {
    reaching.delete(key);
  });
  reaching.set(key, attempt);
  return attempt;
}

/** One attempt per address at a time, shared by every tab that failed on it. */
const reaching = new Map<string, Promise<boolean>>();

async function keepTrying(
  host: string,
  port: number,
  intervalMs: number,
  waitMs: number,
): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await connects(host, port, intervalMs * 2)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

function connects(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const settle = (reached: boolean) => {
      socket.destroy();
      resolve(reached);
    };
    socket.setTimeout(timeoutMs, () => {
      settle(false);
    });
    socket.once("connect", () => {
      settle(true);
    });
    socket.once("error", () => {
      settle(false);
    });
  });
}
