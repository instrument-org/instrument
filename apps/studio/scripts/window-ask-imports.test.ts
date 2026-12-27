// land: every landing. It reads the window's source as text, which `vitest
// related` cannot trace.
// turn end: apps/studio/src/client/**/*.ts, apps/studio/src/client/**/*.tsx, apps/studio/src/shared/**/*.ts

import path from "node:path";
import { expect, it } from "vitest";

import { chainTo, importGraph, STUDIO } from "./import-graph.ts";

const CLIENT = path.join(STUDIO, "src/client");

/** What answers the tab asks main sends a window, as the workspace waits on main. */
const ANSWERS_ASKS = path.join(CLIENT, "components/window/answer-tab-asks.ts");

/** The client a window asks the workspace's host process through. */
const ASKS_HOST = path.join(CLIENT, "rpc/client.ts");

it("a window answers main's tab asks with nothing that asks the host", () => {
  // Not what is loaded only when used, as a link to a project's details is:
  // no answer waits for it.
  const { importedBy } = importGraph([ANSWERS_ASKS]);
  // What puts a found address in a tab is reached, so the graph is read.
  expect([...importedBy.keys()]).toContain(
    path.join(CLIENT, "components/window/named-path.ts"),
  );
  expect(
    importedBy.has(ASKS_HOST) ? chainTo(ASKS_HOST, importedBy) : undefined,
  ).toBeUndefined();
});
