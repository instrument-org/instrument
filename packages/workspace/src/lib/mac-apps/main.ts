import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { appExecPath } from "../app-exec-path";
import { systemBackend } from "./backend";
import { macAppNamed } from "./bundled-apps";
import {
  keepAwakeFromArgs,
  STAY_AWAKE_ARG,
} from "../computer-settings/stay-awake";
import { computerBackend } from "../computer-settings/system";
import {
  askFromArgs,
  ASK_TO_KEEP_ARG,
  TRY_DISPLAYS_ARG,
  tryDisplaysFromArgs,
} from "../computer-settings/try-displays";
import { runOneTool } from "./one-tool";
import { createMacAppServer } from "./server";

/**
 * The bundled Mac apps' MCP server over stdio, started by the app-call path
 * as a local MCP app's server is: `<this file> <server name>`, with the
 * helper's path in `INSTRUMENT_MAC_HELPER` where the build carries it.
 *
 * It runs as Node from the app's own executable, as a child of the app, and
 * starts the helper and `osascript` as children of its own, so macOS holds
 * the app responsible for all of them and asks about Instrument.
 *
 * With a tool's name after the server's, and its arguments as JSON, it runs
 * that one tool, prints the answer as JSON and ends, which is how the app
 * itself reads and undoes a computer setting. With `STAY_AWAKE_ARG` first it
 * is the process that keeps the computer awake; on Windows, with
 * `TRY_DISPLAYS_ARG` it is the one that holds a change to the displays until
 * the person keeps it, and with `ASK_TO_KEEP_ARG` the one that asks them.
 */
async function main(): Promise<void> {
  const [name = "", toolName, json = "{}"] = process.argv.slice(2);
  if (name === STAY_AWAKE_ARG) {
    await keepAwakeFromArgs(process.argv.slice(3));
    return;
  }
  const program = {
    args: [...process.execArgv, process.argv[1] ?? ""],
    command: appExecPath(),
  };
  if (name === TRY_DISPLAYS_ARG) {
    process.exitCode = await tryDisplaysFromArgs(
      process.argv.slice(3),
      program,
    );
    return;
  }
  if (name === ASK_TO_KEEP_ARG) {
    process.exitCode = askFromArgs(process.argv.slice(3));
    return;
  }
  const app = macAppNamed(name);
  if (app === undefined) {
    process.stderr.write(`No Mac app server is called "${name}".\n`);
    process.exit(64);
  }
  const backend = {
    ...systemBackend(process.env.INSTRUMENT_MAC_HELPER || undefined),
    ...(app.changesSettings && {
      computer: computerBackend(program),
    }),
  };
  if (toolName === undefined) {
    await createMacAppServer(app, backend).connect(new StdioServerTransport());
    return;
  }
  process.exitCode = await runOneTool(app, backend, toolName, json);
}

await main();
