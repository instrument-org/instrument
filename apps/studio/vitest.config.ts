import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

// Spelled with its extension because Vite's native config loader -- the one
// that will read this file once it becomes the default -- resolves the
// specifier as written rather than guessing. `allowImportingTsExtensions` in
// `tsconfig.json` is there for this import and nothing else.
import { writeDirectorySeed } from "../../packages/directory/scripts/assemble-directory.ts";
import { FailedTestsReporter } from "../../scripts/failed-tests-reporter.ts";
import { cachedReactCompiler } from "./scripts/react-compiler-plugin.ts";
import { ariaSnapshot } from "./src/tests/commands/aria-snapshot.ts";
import { holdAndDrag } from "./src/tests/commands/hold-and-drag.ts";
import {
  pointerMoveBy,
  pointerPress,
  pointerRelease,
} from "./src/tests/commands/pointer-drag.ts";
import { waitForTestFrame } from "./src/tests/commands/wait-for-test-frame.ts";
import { FlakyReporter } from "./src/tests/flaky-reporter.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/**
 * Whether to compile the whole app window before the browser tests start, which
 * helps only a run where one file renders it while others wait on the browser.
 * One file alone never needs it, nor do several named in full that leave the
 * window's helper alone.
 */
function warmsAppWindow() {
  if (process.env.CI) {
    return true;
  }
  const named = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith("-") && arg.includes("/"))
    .map((arg) => path.resolve(__dirname, arg));
  if (
    named.length === 0 ||
    !named.every((file) => /\.test\.tsx?$/.test(file) && existsSync(file))
  ) {
    return true;
  }
  const files = named.filter((file) => file.endsWith(".browser.test.tsx"));
  return (
    files.length > 1 &&
    files.some((file) =>
      readFileSync(file, "utf8").includes("@/tests/app-window"),
    )
  );
}

/** The files a landing's CI run changes, by absolute path; empty on any other run. */
const changedByLanding = new Set(
  (process.env.LANDING_CHANGED_FILES ?? "")
    .split("\n")
    .filter(Boolean)
    .map((file) => path.resolve(__dirname, "../..", file)),
);

// Match the build-time globals declared by the workspace package
// (see packages/workspace/src/lib/agent-browser.ts and friends). Without
// these defines, importing anything that transitively touches those modules
// (e.g. `@instrument-org/workspace/programs`) blows up at module init in
// the test runner.
//
// `agent-browser` lives in `@instrument-org/workspace`'s deps (not studio's),
// so resolve it relative to that package's `package.json` instead of
// `apps/studio`. ffmpeg, 7-Zip, gawk, jq, sed, sqlite3 and the speech model are
// the copies `ffmpeg:download`, `7zip:download`, `data-tools:download` and
// `speech:download` vendor here.
const workspacePkgRequire = createRequire(
  require.resolve("@instrument-org/workspace/package.json"),
);

const GLOBAL_DEFINES = {
  __AGENT_BROWSER_DIR__: path.dirname(
    workspacePkgRequire.resolve("agent-browser/package.json"),
  ),
  __DARKLINE_DIR__: path.resolve(__dirname, "resources/darkline"),
  __DATA_TOOLS_DIR__: path.resolve(__dirname, "resources/data-tools"),
  __FFMPEG_DIR__: path.resolve(__dirname, "resources/ffmpeg"),
  __PDFIUM_WASM_PATH__: workspacePkgRequire.resolve(
    "@embedpdf/pdfium/pdfium.wasm",
  ),
  __SEVEN_ZIP_DIR__: path.resolve(__dirname, "resources/7zip"),
  __SPEECH_DIR__: path.resolve(__dirname, "resources/speech"),
  __SPEECH_WASM_PATH__: workspacePkgRequire.resolve(
    "phonon-tts/wasm/phonon_tts_bg.wasm",
  ),
} as const;

// Tests read the app directory through the workspace package; assembled
// here so they read an edit under the directory package's `services/`
// without an install.
writeDirectorySeed();

const SHARED_EXCLUDE = [
  "node_modules",
  "dist",
  "directory",
  "out",
  "smoke-test.spec.ts",
];

export default defineConfig({
  define: {
    ...Object.fromEntries(
      Object.entries(GLOBAL_DEFINES).map(([key, value]) => [
        key,
        JSON.stringify(value),
      ]),
    ),
    // The build inlines a preview's name into the shared constants
    // (electron.vite.config.ts); the browser project has no `process` to read
    // it from, and the suite runs as the regular app.
    "process.env.INSTRUMENT_PREVIEW_NAME": JSON.stringify(""),
  },
  // A measured test that renders without the app's stylesheet is measuring a
  // different app, so the browser project loads `globals.css` for real and
  // needs the plugin that compiles it. Inert for the other two projects, which
  // process no CSS.
  //
  // The React Compiler is the other half of that: a component it has rewritten
  // is not the component in the source, and the differences are exactly the
  // ones a render test is for -- what re-renders, and what a cached value goes
  // on reporting after its inputs stop changing. So the suite runs the compiled
  // component, the same as the app does. It comes from disk when any checkout
  // compiled the same text before, since compiling the whole window takes
  // several times as long as the tests that render it.
  plugins: [tailwindcss(), cachedReactCompiler(__dirname)],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
    // A Radix package reached only from the component under test gets
    // pre-bundled on its own and pulls a second React with it, which fails on
    // the first hook it runs. Pinning one copy keeps such a component
    // renderable in the browser project.
    dedupe: ["react", "react-dom"],
  },
  test: {
    clearMocks: true,
    // Many sessions run tests on one machine at once, and Vitest's own default
    // (every core but one per run) lets a handful of runs exhaust its memory.
    // CI has the machine to itself; `--maxWorkers` on the command line wins.
    maxWorkers: process.env.CI ? undefined : "25%",
    globalSetup: [
      "../../scripts/test-turn.ts",
      "../../scripts/test-temp-folder.ts",
    ],
    // On CI a test that passed only on a retry is named with the errors of its
    // failed attempts. It fails the run only on a landing's run and only in a
    // file the landing changes (ci.yml lists them in LANDING_CHANGED_FILES);
    // anywhere else it is a warning. Only the browser project retries.
    //
    // Anywhere else Vitest's own choice stands, which prints passing files to a
    // person and leaves them out for an agent.
    reporters: process.env.CI
      ? [
          "default",
          ...(process.env.GITHUB_ACTIONS ? ["github-actions"] : []),
          new FlakyReporter({
            failFor: (moduleId) => changedByLanding.has(moduleId),
          }),
        ]
      : [...configDefaults.reporters, new FailedTestsReporter()],
    // Three environments, chosen by extension so a file declares which it wants
    // by what it is. Reach for the cheapest one that can actually observe the
    // behavior:
    //
    // - `.test.ts`         node, no DOM. Plain logic. Most tests belong here.
    // - `.test.tsx`        jsdom. Rendering, props, refs. No layout, and no
    //                      `selectionchange`, so nothing the browser itself
    //                      drives can be seen.
    // - `.browser.test.tsx`  real Chromium. Typing, selection, caret, measured
    //                      layout. Slow and heavier to run, so it earns its
    //                      place only where jsdom is blind.
    projects: [
      {
        extends: true,
        test: {
          exclude: [...SHARED_EXCLUDE, "**/*.test.tsx"],
          name: "node",
          setupFiles: ["src/tests/setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          environment: "jsdom",
          exclude: [...SHARED_EXCLUDE, "**/*.browser.test.tsx"],
          include: ["**/*.test.tsx"],
          name: "dom",
          setupFiles: ["src/tests/setup.ts", "src/tests/setup-dom.ts"],
        },
      },
      {
        extends: true,
        // The one Vitest process compiles each module a browser asks for and
        // answers every command a test sends (a hover, a click, and on CI
        // each `expect.element`, which marks the trace). Left to the first
        // file that imports the whole window, compiling its hundreds of
        // modules holds every command meanwhile, up to a minute on a CI
        // runner, and tests in other files time out on a hover or on an
        // `expect.element` of something long on screen. Warmed at the start,
        // each module is served from Vite's cache when a file asks for it.
        // It holds the browser's own connection meanwhile, 45 s or more, so
        // a run that gains nothing from it goes without.
        server: {
          warmup: {
            clientFiles: warmsAppWindow() ? ["./src/tests/app-window.tsx"] : [],
          },
        },
        test: {
          browser: {
            // Playwright can serialize an accessibility tree, hold a press
            // still before it moves and between moves, and Vitest's own browser API can do
            // neither, so both are reached through a command.
            commands: {
              ariaSnapshot,
              holdAndDrag,
              pointerMoveBy,
              pointerPress,
              pointerRelease,
              waitForTestFrame,
            },
            // On a Mac busy with other sessions, compiling the window can hold
            // the browser's connection past the default minute, and the run
            // then fails with no test run.
            connectTimeout: process.env.CI ? undefined : 180_000,
            enabled: true,
            headless: true,
            // Module mocks come from an import map in the tester page. The
            // request interception they otherwise go through checks itself
            // once per file and, on a busy CI runner, gives up after 5 s and
            // loads the file's real modules, failing every test that needed a
            // mock (vitest-dev/vitest#11780). `true` fails outright in a
            // browser with no import maps rather than falling back to that.
            // It ignores a mock of a module imported with `?import` (JSON, SVG).
            importMapMocks: true,
            instances: [{ browser: "chromium" }],
            provider: playwright(),
            // A trace carries a DOM snapshot per action, plus console and
            // network, and is written next to the test only when one fails. It
            // is what makes a failure here readable without reproducing it,
            // which matters most for the failures that are expensive to
            // reproduce. Open one at https://trace.playwright.dev.
            //
            // Written only on CI, which uploads them with the run. A local
            // trace runs to 100 MB, nothing deletes it, and a run with
            // thousands of failures fills the disk; a local failure is
            // re-run instead.
            //
            // One folder for every trace, since Vitest copies each into
            // `.vitest/attachments` under a name made of its whole path, and a
            // long test name under its file's own `__traces__/<file>/` passes
            // the 255-byte file name limit. That copy failing fails the run
            // and skips the retries.
            trace: {
              mode: process.env.CI ? "retain-on-failure" : "off",
              tracesDir: ".vitest/traces",
            },
            // Vitest's default is a phone, which is not a size any part of this
            // app is designed against: anything not given a width by its test
            // would lay itself out for one. Pinned rather than left to follow
            // the default so a measured result does not move under a Vitest
            // upgrade.
            viewport: { height: 900, width: 1280 },
          },
          exclude: SHARED_EXCLUDE,
          include: ["**/*.browser.test.tsx"],
          name: "browser",
          // A flake fails a local run at once. On CI FlakyReporter names a
          // test that passes on a retry, and fails the run over it only in a
          // landing's own files. The retries on CI are also for the log, which
          // then tells a steady failure (three failed attempts) from a flake
          // (a failure, then a pass), with a trace of each failed attempt.
          retry: process.env.CI ? 2 : 0,
          setupFiles: ["src/tests/setup-browser.ts"],
          // Every command a test sends the browser (a click, a key, a hover)
          // is answered by this process, whose one thread also compiles each
          // file a test file imports, the React Compiler and Tailwind
          // included. A file importing the whole window holds it for seconds
          // at a time, and every other file's commands wait that long. On a
          // CI runner that came to more than the default 15 s for tests
          // that take a second on their own.
          testTimeout: process.env.CI ? 60_000 : 15_000,
        },
      },
    ],
  },
});
