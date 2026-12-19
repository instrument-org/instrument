import {
  type LocalNetworkAccess,
  LOCAL_NETWORK_RULES_PATH,
  readLocalNetworkAccess,
} from "@instrument-org/workspace/electron";
import { APP_BUNDLE_ID } from "@instrument-org/shared";
import { execFile } from "node:child_process";
import { createSocket } from "node:dgram";
import { watch } from "node:fs/promises";
import { connect } from "node:net";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** The app's answer to macOS's Local Network setting, read without asking. */
export function localNetworkAccess(): Promise<LocalNetworkAccess> {
  return readLocalNetworkAccess(APP_BUNDLE_ID);
}

/**
 * Each time macOS rewrites its Local Network rules, as a switch in Privacy &
 * Security or an answer to the dialog does. It writes a new file in place of
 * the old, so the folder is watched for the file's name. Nothing off a Mac.
 */
export async function* localNetworkRuleChanges(
  signal: AbortSignal,
): AsyncGenerator<void> {
  if (process.platform !== "darwin") {
    return;
  }
  const name = path.basename(LOCAL_NETWORK_RULES_PATH);
  try {
    for await (const event of watch(path.dirname(LOCAL_NETWORK_RULES_PATH), {
      signal,
    })) {
      if (event.filename === name) {
        yield;
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
}

/**
 * Raises macOS's Local Network dialog for the app on purpose, by reaching
 * the local network from the main process the way a page or a task would:
 * an mDNS query to the multicast group and a connection to the router. The
 * answer lands in the rules file, which `localNetworkRuleChanges` reports;
 * whether either attempt went through says nothing, since the router may
 * listen on no port. With an answer already given, macOS shows nothing.
 */
export async function askForLocalNetwork(): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }
  await Promise.all([sendMdnsQuery(), touchRouter()]);
}

function sendMdnsQuery(): Promise<void> {
  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    // A standard query for `_services._dns-sd._udp.local` PTR records.
    const query = Buffer.from(
      "000000000001000000000000095f7365727669636573075f646e732d7364045f756470056c6f63616c00000c0001",
      "hex",
    );
    socket.once("error", () => {
      socket.close();
      resolve();
    });
    socket.send(query, 5353, "224.0.0.251", () => {
      socket.close();
      resolve();
    });
  });
}

async function touchRouter(): Promise<void> {
  const router = await execFileAsync("/sbin/route", ["-n", "get", "default"])
    .then(({ stdout }) => /gateway:\s*(\S+)/.exec(stdout)?.[1])
    .catch(() => undefined);
  if (router === undefined) {
    return;
  }
  await new Promise<void>((resolve) => {
    const socket = connect({ host: router, port: 80 });
    const settle = () => {
      socket.destroy();
      resolve();
    };
    socket.setTimeout(2000, settle);
    socket.once("connect", settle);
    socket.once("error", settle);
  });
}
