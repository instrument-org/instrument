// land: every landing. It reads main's source as text, which `vitest
// related` cannot trace.
// turn end: apps/studio/src/electron-main/**/*.ts

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { HOST_LOOP_EXCEPTIONS } from "../src/electron-main/lib/host-loops.ts";
import { chainTo, importGraph, STUDIO } from "./import-graph.ts";

const MAIN = path.join(STUDIO, "src/electron-main");

/** What asks the workspace's host process, and waits on its answer. */
const ASKS_HOST = path.join(MAIN, "lib/workspace-host-client.ts");

/** The code that serves the host: main's services, and the start values they are handed. */
const SERVES_HOST = ["index.ts", "start-values.ts"].map((file) =>
  path.join(MAIN, "lib/main-services", file),
);

describe("the code main serves the host with", () => {
  const { importedBy, imports } = importGraph(SERVES_HOST, { dynamic: true });
  /** The files reached that ask the host, by their path in main. */
  const asking = [...imports].flatMap(([file, imported]) =>
    imported.has(ASKS_HOST)
      ? [path.relative(MAIN, file).replaceAll("\\", "/")]
      : [],
  );
  const excepted = HOST_LOOP_EXCEPTIONS.map(({ file }) => file);

  it("does not reach what asks the host, but for the exceptions", () => {
    const reached = asking
      .filter((file) => !excepted.includes(file))
      .map((file) => chainTo(path.join(MAIN, file), importedBy));
    expect(reached).toEqual([]);
  });

  it("reaches every exception, each asking the host", () => {
    expect(excepted.filter((file) => !asking.includes(file))).toEqual([]);
  });

  it("finds in each exception what it may ask while main answers the host", () => {
    const gone = HOST_LOOP_EXCEPTIONS.filter(
      ({ asks, file }) =>
        asks !== undefined &&
        !readFileSync(path.join(MAIN, file), "utf8").includes(
          `${asks.split(".").at(-1) ?? asks}(`,
        ),
    );
    expect(gone).toEqual([]);
  });
});
