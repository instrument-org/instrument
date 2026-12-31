// land: every landing
// turn end: apps/studio/native/mac-helper/**
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const HELPER = fileURLToPath(
  new URL("../../../native/mac-helper", import.meta.url),
);

const BEGAN = 1;
const CHANGED = 4;
const ENDED = 8;

/** A step of a gesture: its name, then where the fingers are or how far it scrolled, then the scroll's phase. */
type Step = [name: string, x?: number, y?: number, phase?: number];

/** Two fingers on the trackpad, and a scroll the page had no use for. */
const BEGUN: Step[] = [
  ["down", 0.4, 0.5],
  ["scroll", 0, 0, BEGAN],
  ["scroll", 8, 0, CHANGED],
  ["unused"],
  ["move", 0.405, 0.5],
  ["scroll", 8, 0, CHANGED],
];

describe.skipIf(process.platform !== "darwin")("two-finger swipes", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-swipes-"));
    const headers = path.join(
      path.dirname(require.resolve("node-api-headers/package.json")),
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
        "addon/swipe.m",
        "cloudkit/notice.m",
      ]),
      build("harness.node", ["addon/swipe-harness.m"]),
    ]);
    await fs.writeFile(
      path.join(dir, "run.cjs"),
      `const heard = [];
const mac = require("./module.node");
const harness = require("./harness.node");
mac.watchSwipes((json) => heard.push(JSON.parse(json)));
const number = harness.open();
const follows = mac.followSwipes(number);
const kept = JSON.parse(process.argv[2]).map((step) =>
  step[0] === "refuse" ? mac.refuseSwipe(number) : harness.send(...step));
setImmediate(() => setImmediate(() => {
  console.log(JSON.stringify({ follows, heard, kept: kept.at(-1) }));
  process.exit();
}));
`,
    );
  }, 60_000);

  afterAll(async () => {
    await fs.rm(dir, { force: true, recursive: true });
  });

  /** What the window is told of a gesture, a line a step, and whether its last scroll was kept from the page. */
  async function swipe(steps: Step[]) {
    const { stdout } = await exec(process.execPath, [
      path.join(dir, "run.cjs"),
      JSON.stringify(steps),
    ]);
    const { follows, heard, kept } = z
      .object({
        follows: z.boolean(),
        heard: z.array(
          z.object({
            direction: z.string(),
            progress: z.number(),
            state: z.string(),
          }),
        ),
        kept: z.boolean().optional(),
      })
      .parse(JSON.parse(stdout));
    expect(follows).toBe(true);
    return {
      heard: heard.map(
        ({ direction, progress, state }) =>
          `${direction} ${state} ${progress.toFixed(1)}`,
      ),
      kept,
    };
  }

  it("goes through once the fingers go far enough, and keeps the coasting after it from the page", async () => {
    expect(
      await swipe([
        ...BEGUN,
        ["move", 0.44, 0.5],
        ["move", 0.5, 0.505],
        ["up", 0.5, 0.505],
        ["coast", 20, 0, CHANGED],
      ]),
    ).toMatchInlineSnapshot(`
      {
        "heard": [
          "back pulling 0.1",
          "back pulling 0.5",
          "back pulling 1.0",
          "back released 1.0",
        ],
        "kept": true,
      }
    `);
  });

  it("reports a swipe pulled back before it is let go as not far enough", async () => {
    const { heard } = await swipe([
      ...BEGUN,
      ["move", 0.5, 0.5],
      ["move", 0.42, 0.5],
      ["up", 0.42, 0.5],
    ]);
    expect(heard.at(-1)).toBe("back released 0.2");
  });

  it("goes forward the other way", async () => {
    const { heard } = await swipe([
      ["down", 0.5, 0.5],
      ["scroll", 0, 0, BEGAN],
      ["scroll", -8, 0, CHANGED],
      ["unused"],
      ["move", 0.4, 0.5],
      ["scroll", -8, 0, CHANGED],
      ["up", 0.4, 0.5],
    ]);
    expect(heard.at(-1)).toBe("forward released 1.0");
  });

  it.each<{ steps: Step[]; what: string }>([
    {
      what: "the page used, though it later ran out of room",
      steps: [
        ["down", 0.4, 0.5],
        ["scroll", 0, 0, BEGAN],
        ["scroll", 8, 0, CHANGED],
        ["used"],
        ["unused"],
        ["move", 0.5, 0.5],
        ["scroll", 8, 0, CHANGED],
      ],
    },
    {
      what: "the page has said nothing of",
      steps: [
        ["down", 0.4, 0.5],
        ["scroll", 0, 0, BEGAN],
        ["move", 0.5, 0.5],
        ["scroll", 8, 0, CHANGED],
      ],
    },
    {
      what: "that goes up or down as much as across",
      steps: [
        ["down", 0.4, 0.5],
        ["scroll", 0, 0, BEGAN],
        ["scroll", 8, 8, CHANGED],
        ["unused"],
        ["move", 0.45, 0.45],
        ["scroll", 8, 8, CHANGED],
      ],
    },
  ])("leaves the page a scroll $what", async ({ steps }) => {
    expect(await swipe(steps)).toEqual({ heard: [], kept: false });
  });

  it("gives the scroll back when a swipe turns up or down, or is refused", async () => {
    const turned = await swipe([
      ...BEGUN,
      ["move", 0.43, 0.7],
      ["scroll", 0, 30, CHANGED],
    ]);
    expect(turned.heard.at(-1)).toBe("back canceled 0.0");
    expect(turned.kept).toBe(false);
    const refused = await swipe([
      ...BEGUN,
      ["refuse"],
      ["move", 0.5, 0.5],
      ["scroll", 30, 0, CHANGED],
    ]);
    expect(refused.heard.at(-1)).toBe("back canceled 0.0");
    expect(refused.kept).toBe(false);
  });

  it("follows the scroll of a device that says nothing of its fingers", async () => {
    const { heard, kept } = await swipe([
      ["scroll", 0, 0, BEGAN],
      ["scroll", 8, 0, CHANGED],
      ["unused"],
      ["scroll", 100, 0, CHANGED],
      ["scroll", 120, 0, CHANGED],
      ["scroll", 0, 0, ENDED],
    ]);
    expect(heard).toEqual([
      "back pulling 0.5",
      "back pulling 1.0",
      "back released 1.0",
    ]);
    // Chromium has to hear a scroll end.
    expect(kept).toBe(false);
  });

  // The place is Chromium's own and no API of Electron's, so an upgrade can
  // take it away, and two fingers would then only scroll.
  it("has a place in the Electron the app runs on", async () => {
    const electron = path.dirname(require.resolve("electron/package.json"));
    const framework = path.join(
      electron,
      "dist/Electron.app/Contents/Frameworks/Electron Framework.framework/Electron Framework",
    );
    const missing = new Set([
      "RenderWidgetHostViewCocoa",
      "setResponderDelegate:",
      "handleEvent:",
      "rendererHandledGestureScrollEvent:consumed:",
      "rendererHandledOverscrollEvent:",
    ]);
    let tail = "";
    for await (const chunk of createReadStream(framework, {
      encoding: "latin1",
      highWaterMark: 1 << 24,
    })) {
      const text = tail + String(chunk);
      for (const name of missing) {
        if (text.includes(name)) {
          missing.delete(name);
        }
      }
      if (missing.size === 0) {
        break;
      }
      tail = text.slice(-100);
    }
    expect([...missing]).toEqual([]);
  });
});
