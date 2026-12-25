// turn end, regenerating: packages/workspace/src/lib/workspace-host/**/*.ts, packages/workspace/src/rpc/**/*.ts
import { type AnyRouter, resolveContractProcedures } from "@orpc/server";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { hostRouter } from "./host-router";
import {
  ANSWERED_IN_HOST,
  HOST_STREAMS,
  HostRequestSchema,
  INBOX,
  MAIN_ROWS,
  rowsByPath,
  WHY_IN_MAIN,
} from "./protocol";

const REFERENCE = path.resolve(
  import.meta.dirname,
  "../../../../../docs/architecture/workspace-host-wire.md",
);

/** Every procedure of `router` by its dotted path, in order. */
async function procedurePaths(router: AnyRouter): Promise<string[]> {
  const paths: string[] = [];
  await resolveContractProcedures({ path: [], router }, ({ path: at }) => {
    paths.push(at.join("."));
  });
  return paths.toSorted();
}

/**
 * Whether the host's procedure at `at` answers a stream: under a `live` or
 * `events` group, called `live`, or one of `HOST_STREAMS`
 * (protocol.test-d.ts holds the three to the router's own outputs).
 */
function isHostStream(at: string): boolean {
  const names = at.split(".");
  return (
    names.slice(0, -1).some((name) => name === "live" || name === "events") ||
    names.at(-1) === "live" ||
    (HOST_STREAMS as readonly string[]).includes(at)
  );
}

function table(head: string[], rows: string[][]): string {
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

const code = (text: string) => `\`${text}\``;

/** The reference, from `protocol.ts` and the routers the host serves. */
async function wireReference(): Promise<string> {
  const host = await procedurePaths(hostRouter);
  const mainRows = rowsByPath(MAIN_ROWS);
  const whyInMain: Record<string, string> = WHY_IN_MAIN;
  const methods = HostRequestSchema.options.map(
    (request) => request.shape.method.value,
  );
  const internal = host.filter((at) => at.startsWith("internal."));
  const workspace = host.filter((at) => at.startsWith("workspace."));
  return `${[
    "# The workspace host's wire",
    "",
    "Every procedure on every port between main, the workspace's host process and the windows, generated from `packages/workspace/src/lib/workspace-host/protocol.ts` and the routers the host serves. `pnpm fix` writes it again; `wire-reference.test.ts` fails while it is out of date. [workspace-host.md](workspace-host.md) says what each port is for and why each crossing lives where it does.",
    "",
    "## Control port",
    "",
    "JSON-RPC 2.0, one connection from main per run of the host, `hello` first (`HostRequestSchema`).",
    "",
    table(
      ["Method"],
      methods.map((method) => [code(method)]),
    ),
    "",
    "## Main port: the host calls main",
    "",
    `${Object.keys(mainRows).length} rows (\`MAIN_ROWS\`). A \`notice\` goes one way through the notice lane, \`notices.post\`, in the order the host said it; the rest are procedures of their own, a \`json\` one answering its answer's JSON text. Why each lives in main is \`WhyInMain\` in \`protocol.ts\`.`,
    "",
    table(
      ["Row", "Kind", "Why in main"],
      Object.entries(mainRows)
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([at, kind]) => [code(at), kind, whyInMain[at] ?? ""]),
    ),
    "",
    "## Functions of the workspace config the host answers itself",
    "",
    "`mirror` reads the host's copy of main's state (`MainState`); `host` answers from what the host holds or reads of the system itself.",
    "",
    table(
      ["Function", "Answered by"],
      Object.entries(ANSWERED_IN_HOST).map(([at, by]) => [code(at), by]),
    ),
    "",
    "## Host port: main calls the workspace",
    "",
    `${internal.length} procedures only main may call, and the ${workspace.length} of the window port below.`,
    "",
    table(
      ["Procedure", "Kind"],
      internal.map((at) => [code(at), isHostStream(at) ? "stream" : "call"]),
    ),
    "",
    "### Inbox messages",
    "",
    "What main tells the host one way, in numbered batches through `internal.inbox.post` (`INBOX`).",
    "",
    table(
      ["Message", "Before the start", "Each run"],
      Object.entries(INBOX).map(([type, rule]) => [
        code(type),
        rule.beforeStart,
        rule.eachRun,
      ]),
    ),
    "",
    "## Window ports: a window calls the workspace",
    "",
    `${workspace.length} procedures, served to each window on a port of its own and to main on the host port.`,
    "",
    table(
      ["Procedure", "Kind"],
      workspace.map((at) => [code(at), isHostStream(at) ? "stream" : "call"]),
    ),
  ].join("\n")}\n`;
}

describe("the workspace host's wire reference", () => {
  it("lists every procedure on every port as the code has them", async () => {
    await expect(await wireReference()).toMatchFileSnapshot(REFERENCE);
  });
});
