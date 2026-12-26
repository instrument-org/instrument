import { type Client } from "@modelcontextprotocol/sdk/client/index.js";
import ms from "ms";
import { noop } from "radashi";

import { type PacedCall } from "../app-pace";

/** How long a connection waits for its next operation before it is closed. */
const KEPT_MS = ms("30 seconds");

/** An open connection to an MCP server, and the operation that has it. */
export interface KeptConnection {
  client: Client;
  use: { paced?: PacedCall; signal?: AbortSignal };
}

const kept = new Map<
  string,
  { connection: KeptConnection; expiry: NodeJS.Timeout }[]
>();

/** Takes a connection kept under this name, for one operation alone. */
export function takeConnection(name: string): KeptConnection | undefined {
  const idle = kept.get(name);
  const last = idle?.pop();
  if (idle?.length === 0) {
    kept.delete(name);
  }
  clearTimeout(last?.expiry);
  return last?.connection;
}

/** Keeps a connection whose operation is done for the next one under this name. */
export function keepConnection(name: string, connection: KeptConnection): void {
  connection.use.paced = undefined;
  connection.use.signal = undefined;
  const entry = {
    connection,
    expiry: setTimeout(() => {
      const idle = kept.get(name) ?? [];
      const left = idle.filter((each) => each !== entry);
      if (left.length > 0) {
        kept.set(name, left);
      } else {
        kept.delete(name);
      }
      void connection.client.close().catch(noop);
    }, KEPT_MS),
  };
  entry.expiry.unref();
  kept.set(name, [...(kept.get(name) ?? []), entry]);
}
