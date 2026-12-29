// land: every landing
// turn end: apps/studio/native/mac-helper/**
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const exec = promisify(execFile);
const HELPER = fileURLToPath(
  new URL("../../../native/mac-helper", import.meta.url),
);

// The module is built from its source here, so the test follows an edit no
// `pnpm build:mac-helper` has picked up, and runs in a process of its own,
// which an exception in it would end.
describe.skipIf(process.platform !== "darwin")("presses macOS gives", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-presses-"));
    const headers = path.join(
      path.dirname(
        createRequire(import.meta.url).resolve("node-api-headers/package.json"),
      ),
      "include",
    );
    const build = (out: string, sources: string[]) =>
      exec("clang", [
        ..."-bundle -undefined dynamic_lookup -fobjc-arc".split(" "),
        ...["AppKit", "Foundation", "Security", "UserNotifications"].flatMap(
          (name) => ["-framework", name],
        ),
        "-I",
        headers,
        ...sources.map((source) => path.join(HELPER, source)),
        "-o",
        path.join(dir, out),
      ]);
    await Promise.all([
      build("module.node", [
        "addon/addon.m",
        "cloudkit/notice.m",
        "key-value-store/watch.m",
      ]),
      build("harness.node", ["addon/press-harness.m"]),
    ]);
    await fs.writeFile(
      path.join(dir, "run.cjs"),
      `const heard = [];
require("./module.node").watchPresses((json) => heard.push(JSON.parse(json)));
const { press } = require("./harness.node");
for (const [x, y] of JSON.parse(process.argv[2])) press(Number(x), Number(y));
setImmediate(() => setImmediate(() => {
  console.log(JSON.stringify(heard.map(({ x, y }) => [x, y])));
  process.exit();
}));
`,
    );
  }, 60_000);

  afterAll(async () => {
    await fs.rm(dir, { force: true, recursive: true });
  });

  it.each([
    { place: "that is no number", x: "NaN", y: "NaN" },
    { place: "far off the window", x: 300_000, y: 300_000 },
  ])(
    "leaves out a window switcher's press at a place $place",
    async ({ x, y }) => {
      const { stdout } = await exec(process.execPath, [
        path.join(dir, "run.cjs"),
        JSON.stringify([
          [x, y],
          [10, 20],
        ]),
      ]);
      // The hand's press after it, from the top left of a window 100 high.
      expect(JSON.parse(stdout)).toEqual([[10, 80]]);
    },
    30_000,
  );
});
