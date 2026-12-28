import { APP_EXECUTABLE, APP_NAME } from "@instrument-org/shared";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type Browser, chromium, type Page } from "playwright";
import { noop } from "radashi";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  registerStub,
  startModelStub,
} from "../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";

const SCREENSHOTS_DIR = path.join(process.cwd(), "smoke-test-screenshots");

function runPnpmScript(
  script: string,
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["run", script], {
      cwd: options.cwd,
      env: options.env,
      shell: process.platform === "win32",
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `pnpm run ${script} failed with code ${String(code)}${signal == null ? "" : ` signal ${signal}`}`,
        ),
      );
    });
  });
}

const isAppWindow = (url: string) => url.includes("#/");

/** A port nothing is listening on, for the app's DevTools endpoint. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") {
          resolve(address.port);
        } else {
          reject(new Error("no port assigned"));
        }
      });
    });
  });
}

/** Connects to the app's DevTools endpoint once it is listening. */
async function connectWhenListening(
  port: number,
  timeoutMs: number,
): Promise<Browser> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

/**
 * Lets go of the app's DevTools endpoint. Waits a second at most for the app
 * to close its end: on Linux it never does, and Playwright alone waits 30
 * seconds for it. The socket goes with the app either way.
 */
async function disconnect(browser: Browser) {
  await Promise.race([browser.close().catch(noop), delay(1000)]);
}

/** The archive the packaged app actually loads its dependencies from. */
function asarPath(executablePath: string): string {
  const resources =
    process.platform === "darwin"
      ? path.resolve(path.dirname(executablePath), "../Resources")
      : path.join(path.dirname(executablePath), "resources");
  return path.join(resources, "app.asar");
}

async function resolveExecutablePath(distPath: string): Promise<string> {
  const platform = process.platform;

  if (platform === "win32") {
    return path.join(distPath, `win-unpacked/${APP_NAME}.exe`);
  }
  if (platform !== "darwin") {
    // electron-builder names the folder by arch everywhere but x64.
    const dir =
      process.arch === "x64"
        ? "linux-unpacked"
        : `linux-${process.arch}-unpacked`;
    return path.join(distPath, `${dir}/${APP_EXECUTABLE}`);
  }

  // Fall back to the last spelling so the caller's own access check reports
  // the missing path, with the dist listing it already prints.
  let executablePath = "";
  for (const dir of ["mac-arm64", "mac-x64", "mac"]) {
    executablePath = path.join(
      distPath,
      `${dir}/${APP_NAME}.app/Contents/MacOS/${APP_NAME}`,
    );
    try {
      await fs.access(executablePath);
      return executablePath;
    } catch {
      // Try the next architecture directory.
    }
  }
  return executablePath;
}

function runAsNode(
  executablePath: string,
  script: string,
): Promise<{ code: null | number; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, ["-e", script], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      timeout: 60_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stderr, stdout });
    });
  });
}

describe("Studio Smoke Test", () => {
  let distPath: string;
  let tempUserDataDir: string;
  // The release job packages the app itself and hands its output folder over,
  // so the bytes tested are the signed ones that ship; that folder is the
  // job's, and stays.
  const packagedDist = process.env.SMOKE_TEST_DIST_DIR;

  beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
    tempUserDataDir = await fs.mkdtemp(
      path.join(tmpdir(), `${APP_EXECUTABLE}-smoke-test-`),
    );
    if (packagedDist) {
      distPath = packagedDist;
      return;
    }
    // Must run the app outside of the monorepo to avoid inheriting node modules
    distPath = await fs.mkdtemp(
      path.join(tmpdir(), `${APP_EXECUTABLE}-smoke-app-`),
    );

    await runPnpmScript("build:env:unsigned", {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ELECTRON_BUILDER_OUTPUT_DIR: distPath,
      },
    });
    // GitHub's Mac runner takes about five minutes to build and package, and
    // more on a slow day.
  }, 600_000);

  afterAll(async () => {
    // Windows keeps a handle on the packaged executable for a moment after the
    // app exits, so the unlink needs retries -- and cleanup of a temp directory
    // must never turn a passing suite red.
    for (const dir of packagedDist
      ? [tempUserDataDir]
      : [distPath, tempUserDataDir]) {
      try {
        await fs.rm(dir, {
          force: true,
          maxRetries: 10,
          recursive: true,
          retryDelay: 200,
        });
      } catch (error) {
        console.warn(`Could not remove ${dir}:`, error);
      }
    }
  });

  it("should not contain monorepo paths baked into compiled bundles", async () => {
    // Guards against build-time path resolution leaking into the bundle as a
    // hardcoded string (e.g. require.resolve() in dev mode). First caught with
    // ffmpeg-static: the app passed the smoke test but launched with no window
    // on any other machine. Only main/preload run in Node and can do fs requires;
    // the renderer is irrelevant here.
    const repoRoot = path.resolve(process.cwd(), "../..");
    // Check both slash styles -- vite may normalize to "/" even on Windows.
    const repoRootForward = repoRoot.replaceAll("\\", "/");

    const bundleFiles = [
      path.join(process.cwd(), "out/main/index.js"),
      path.join(process.cwd(), "out/preload/index.mjs"),
    ];

    for (const bundleFile of bundleFiles) {
      const label = `${path.basename(path.dirname(bundleFile))}/${path.basename(bundleFile)}`;
      const content = await fs.readFile(bundleFile, "utf8");

      for (const needle of [repoRoot, repoRootForward]) {
        const idx = content.indexOf(needle);
        if (idx === -1) {
          continue;
        }

        // Snippet avoids vitest diffing the entire bundle (thousands of lines).
        const snippetStart = Math.max(0, idx - 60);
        const snippetEnd = Math.min(content.length, idx + needle.length + 60);
        const snippet = content.slice(snippetStart, snippetEnd).trim();
        expect.fail(
          `${label} contains a baked-in monorepo path.\n` +
            `  needle: ${needle}\n` +
            `  context: ...${snippet}...`,
        );
      }
    }
  });

  // The agent's shell reaches its heavier commands through files resolved at
  // runtime -- a worker beside the bundle entry, a wasm blob next to it -- and
  // packaging decides whether those are still there. Nothing in the dev test
  // suite can see that, because it runs against node_modules. So run those
  // commands through the archive the shipped app loads, under the shipped
  // runtime: sqlite3 needs its worker, a worker thread to load it, and sql.js
  // to read wasm out of the archive.
  it("runs bash commands from inside the packaged archive", async () => {
    const executablePath = await resolveExecutablePath(distPath);
    const nodeModules = path.join(asarPath(executablePath), "node_modules");

    const { code, stderr, stdout } = await runAsNode(
      executablePath,
      `
      const path = require("node:path");
      const { pathToFileURL } = require("node:url");
      (async () => {
        // The app imports just-bash as ESM; require.resolve would hand back
        // the CommonJS entry, which is a different bundle with different
        // chunk wiring, and the package's exports map does not expose its
        // manifest anyway. Read the import condition off the manifest.
        const packageDir = path.join(${JSON.stringify(nodeModules)}, "just-bash");
        const manifest = require(path.join(packageDir, "package.json"));
        const entry = path.join(packageDir, manifest.exports["."].import.default);
        const { Bash } = await import(pathToFileURL(entry).href);
        const bash = new Bash({ commands: ["sqlite3"] });
        const result = await bash.exec(
          "sqlite3 /db 'create table t(a); insert into t values(41); select a+1 from t;'",
        );
        process.stdout.write("SANDBOX_SMOKE " + JSON.stringify({ entry, result }) + "\\n", () => process.exit(0));
      })().catch((error) => {
        process.stdout.write("SANDBOX_SMOKE_ERROR " + String(error && error.stack ? error.stack : error) + "\\n");
        process.exit(1);
      });
      `,
    );

    const line = stdout
      .split("\n")
      .find((entry) => entry.startsWith("SANDBOX_SMOKE"));
    expect(
      line?.startsWith("SANDBOX_SMOKE "),
      `sandbox probe did not report a result.\nstdout: ${stdout}\nstderr: ${stderr}`,
    ).toBe(true);

    interface Run {
      exitCode: number;
      stderr: string;
      stdout: string;
    }
    const parsed = JSON.parse((line ?? "").slice("SANDBOX_SMOKE ".length)) as {
      entry: string;
      result: Run;
    };

    expect(parsed.entry).toContain("app.asar");
    expect(parsed.result.stderr, "sqlite3 stderr").toBe("");
    expect(parsed.result.stdout.trim(), "sqlite3 stdout").toBe("42");
    expect(parsed.result.exitCode, "sqlite3 exit code").toBe(0);
    expect(code).toBe(0);
  }, 120_000);

  // ripgrep and uv already run their `--version` in the afterPack hook. These
  // three do not where the build host cannot run them, so resolve them the way
  // the app does rather than by hand: a binary still inside the archive cannot
  // be executed at all, and a foreign-arch one left behind by pruning only
  // fails when something runs it.
  it("runs the vendored binaries the sandbox shells out to", async () => {
    const executablePath = await resolveExecutablePath(distPath);
    const nodeModules = path.join(asarPath(executablePath), "node_modules");
    // Where electron-builder unpacks `resources/**`, which download-ffmpeg.ts
    // fills; the app reads it from beside the asar.
    const ffmpegBin = path.join(
      `${asarPath(executablePath)}.unpacked`,
      "resources",
      "ffmpeg",
      "bin",
    );

    const { code, stderr, stdout } = await runAsNode(
      executablePath,
      `
      const path = require("node:path");
      const { execFileSync } = require("node:child_process");
      const { createRequire } = require("node:module");
      try {
        const req = createRequire(path.join(${JSON.stringify(nodeModules)}, "probe.js"));
        const exe = process.platform === "win32" ? ".exe" : "";
        const ffmpegBin = ${JSON.stringify(ffmpegBin)};
        const probes = [
          ["ffmpeg", path.join(ffmpegBin, "ffmpeg" + exe), "-version"],
          ["ffprobe", path.join(ffmpegBin, "ffprobe" + exe), "-version"],
          ["git", req("dugite").resolveGitBinary(), "--version"],
        ];
        const report = {};
        for (const [name, binary, flag] of probes) {
          report[name] = {
            binary,
            version: execFileSync(binary, [flag], { encoding: "utf8" }).split("\\n")[0],
          };
        }
        process.stdout.write("SANDBOX_BINARIES " + JSON.stringify(report) + "\\n");
      } catch (error) {
        process.stdout.write("SANDBOX_BINARIES_ERROR " + String(error && error.stack ? error.stack : error) + "\\n");
        process.exit(1);
      }
      `,
    );

    const line = stdout
      .split("\n")
      .find((entry) => entry.startsWith("SANDBOX_BINARIES"));
    expect(
      line?.startsWith("SANDBOX_BINARIES "),
      `binary probe did not report a result.\nstdout: ${stdout}\nstderr: ${stderr}`,
    ).toBe(true);

    const report = JSON.parse(
      (line ?? "").slice("SANDBOX_BINARIES ".length),
    ) as Record<string, { binary: string; version: string }>;

    for (const [name, expected] of [
      ["ffmpeg", /^ffmpeg version /],
      ["ffprobe", /^ffprobe version /],
      ["git", /^git version /],
    ] as const) {
      expect(report[name]?.version, `${name} --version`).toMatch(expected);
      expect(
        report[name]?.binary,
        `${name} runs from outside the archive`,
      ).toContain("app.asar.unpacked");
    }
    expect(code).toBe(0);
  }, 120_000);

  it("should launch the app and verify basic functionality", async () => {
    const executablePath = await resolveExecutablePath(distPath);

    try {
      await fs.access(executablePath);
    } catch {
      let distContents = "unable to read dist directory";
      try {
        const files = await fs.readdir(distPath);
        distContents = files.join(", ");
      } catch {
        // Keep default message
      }
      throw new Error(
        `Executable not found at: ${executablePath}\nAvailable dist contents: ${distContents}`,
      );
    }

    // Some editor integrations export ELECTRON_RUN_AS_NODE, and a GUI launch
    // that inherits it runs as plain Node: no window, no output, no crash
    // report, which reads like a signing or bundle failure rather than an
    // environment one.
    const appEnv: NodeJS.ProcessEnv = { ...process.env };
    delete appEnv.ELECTRON_RUN_AS_NODE;

    // Attached over Chromium's DevTools endpoint rather than Playwright's
    // electron.launch, which waits on a main-process `--inspect` debugger that
    // the packaged app's EnableNodeCliInspectArguments fuse refuses. This
    // drives the binary exactly as it ships.
    const port = await freePort();
    const childProcess = spawn(
      executablePath,
      [
        ...(process.platform === "linux"
          ? ["--no-sandbox", "--disable-gpu"]
          : []),
        `--remote-debugging-port=${port}`,
      ],
      {
        env: {
          ...appEnv,
          ELECTRON_ENABLE_CONSOLE_LOGGING: "true",
          INSTRUMENT_TEST_COPY: tempUserDataDir,
          SKIP_ONBOARDING: "true",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const exited = new Promise<void>((resolve) => {
      childProcess.once("exit", () => {
        resolve();
      });
    });

    childProcess.stdout.on("data", (data: Buffer | string) => {
      console.log(Buffer.isBuffer(data) ? data.toString("utf8") : data);
    });

    childProcess.stderr.on("data", (data: Buffer | string) => {
      console.error(Buffer.isBuffer(data) ? data.toString("utf8") : data);
    });

    const browser = await connectWhenListening(port, 60_000);
    const windows = () =>
      browser.contexts().flatMap((context) => context.pages());

    // The app runs with SKIP_ONBOARDING, so only the AppShell window launches;
    // locate it by URL rather than index since ordering isn't guaranteed.
    const startTime = Date.now();

    let appWindow = windows().find((w) => isAppWindow(w.url()));
    while (!appWindow && Date.now() - startTime < 30_000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      appWindow = windows().find((w) => isAppWindow(w.url()));
    }

    const windowUrls = windows().map((w) => w.url());
    expect(
      appWindow,
      `app window found (all window URLs: ${windowUrls.join(", ")})`,
    ).toBeDefined();

    if (!appWindow) {
      throw new Error(`app window not found. URLs: ${windowUrls.join(", ")}`);
    }

    appWindow.on("console", (msg) => {
      console.log(msg.text());
    });

    const windowConfigs = [
      { name: "app", state: "visible", testId: "app-page", window: appWindow },
    ] as const;

    for (const { name, state, testId, window } of windowConfigs) {
      const locator = window.locator(`[data-testid="${testId}"]`);
      await locator.waitFor({ state, timeout: 30_000 });
      expect(
        await locator.count(),
        `${name} window: [data-testid="${testId}"] element found`,
      ).toBe(1);
    }

    const osSuffix = process.platform;
    await Promise.all(
      windowConfigs.map(async ({ name, window }) => {
        await window
          .screenshot({
            path: path.join(SCREENSHOTS_DIR, `${name}-window-${osSuffix}.png`),
            scale: "css",
          })
          .catch(() => noop);
      }),
    );

    await disconnect(browser);
    childProcess.kill();
    await exited;

    const workspaceDataDir = path.join(
      tempUserDataDir,
      "workspace",
      ".instrument",
    );
    const requiredPaths = [
      path.join(tempUserDataDir, "runtime", "bin"),
      path.join(tempUserDataDir, "machine-state.json"),
      path.join(workspaceDataDir, "workspace.json"),
      // The default workspace's machine folder, named by its local id.
      path.join(tempUserDataDir, "machine", "default", "owner.json"),
      path.join(tempUserDataDir, "machine", "default", "preferences.json"),
    ];

    for (const filePath of requiredPaths) {
      let exists = true;
      try {
        await fs.access(filePath);
      } catch {
        exists = false;
      }
      expect(exists, `File exists: ${filePath}`).toBe(true);
    }

    // What the app keeps in the workspace is in its `.instrument/`, leaving
    // the top level to the person's own work.
    const topLevel = await fs.readdir(path.join(tempUserDataDir, "workspace"));
    expect(
      topLevel.filter((name) =>
        [
          "apps",
          "chats",
          "drafts",
          "memory",
          "skills",
          "tasks",
          "projects",
        ].includes(name),
      ),
      "workspace: no app folder at the top level",
    ).toEqual([]);

    // Validate machine-state.json was written at boot: a packaged launch
    // records the version it ran. It holds no identifier for this computer.
    const appStateContent = await fs.readFile(
      path.join(tempUserDataDir, "machine-state.json"),
      "utf8",
    );
    const appState = JSON.parse(appStateContent) as Record<string, unknown>;
    expect(
      appState.lastLaunchedVersion,
      "machine-state.json: lastLaunchedVersion is recorded on first launch",
    ).toEqual(expect.any(String));
    expect(
      Object.keys(appState),
      "machine-state.json: no install identifier",
    ).not.toContain("telemetryId");

    // The machine data move ran on the first launch and recorded the format
    // it left the workspace in.
    const identity = JSON.parse(
      await fs.readFile(path.join(workspaceDataDir, "workspace.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(
      identity.formatVersion,
      "workspace.json: formatVersion is recorded on first launch",
    ).toEqual(expect.any(Number));
    expect(identity.formatVersion).toBeGreaterThan(0);
  });

  // A launch brings back every window that was open, each with its tab groups
  // and tabs, the one last in front on top (docs/architecture/windows.md).
  // What it brings back is what the last session wrote: all of it on a quit,
  // and on a crash whatever reached the disk before it, which the kept state
  // writes a beat after each change. So each case starts from state seeded on
  // disk, makes one change in the running app, ends it, and checks the next
  // launch on the same data shows the change. A crash also leaves one "didn't
  // close properly" problem for Help (docs/architecture/crashes-and-freezes.md).
  //
  // A quit is SIGTERM, the quit the system starts, which tears down as Cmd+Q
  // does without asking. Nothing outside a Windows process can ask it to quit
  // short of closing its windows, which records them closed, so Windows runs
  // the crash alone.
  for (const ending of ["quitting", "a crash"] as const) {
    it.skipIf(ending === "quitting" && process.platform === "win32")(
      `brings back windows, tab groups and tabs after ${ending}`,
      async () => {
        const isCrash = ending === "a crash";
        const userData = await fs.mkdtemp(
          path.join(tmpdir(), `${APP_EXECUTABLE}-smoke-restore-`),
        );
        const keptDir = path.join(userData, "machine", "default", "window");
        // The page tab's page, served here so it loads offline on every system.
        const pageServer = await servePage();
        const pageUrl = pageServer.url;
        await seedRestoreState(userData, pageUrl);
        // The windows as main records them, the one in front last.
        const openWindows = async () =>
          (
            await readJson(
              path.join(keptDir, "window-state.json"),
              z.object({ openIds: z.array(z.string()) }),
            )
          )?.openIds;
        const executablePath = await resolveExecutablePath(distPath);
        let app: LaunchedApp | undefined;
        try {
          app = await launchApp(executablePath, userData);
          const first = await windowsByGroup(app, 2);
          await expect
            .poll(() => lookOf(first.a), { timeout: 30_000 })
            .toEqual(SEEDED.a.look);
          await expect
            .poll(() => lookOf(first.b), { timeout: 30_000 })
            .toEqual(SEEDED.b.look);

          // The change: another tab up in A, and A in front of B, which came
          // up in front.
          await first.a.click(`[data-tab-key="${TABS.page}"]`);
          await debugRpc(first.a, "window.bringForward");
          if (isCrash) {
            // Killed only once both reached the disk, which is what a crash
            // keeps; what it loses in the beat before is not this test's.
            await expect
              .poll(
                async () => [
                  await openWindows(),
                  (
                    await readJson(
                      path.join(keptDir, "groups.json"),
                      // Only the group the change was made in: the file
                      // holds markers beside the groups (`tab-ids-moved.v1`).
                      z.object({
                        [`tab-groups.v4/${GROUPS.a1}`]: z.object({
                          sides: z.array(z.object({ up: z.string() })),
                        }),
                      }),
                    )
                  )?.[`tab-groups.v4/${GROUPS.a1}`]?.sides[0]?.up,
                ],
                { timeout: 10_000 },
              )
              .toEqual([["wb", "app"], TABS.page]);
          }
          await endApp(app, isCrash ? "SIGKILL" : "SIGTERM");
          app = undefined;

          app = await launchApp(executablePath, userData);
          const second = await windowsByGroup(app, 2);
          await expect
            .poll(() => lookOf(second.a), { timeout: 30_000 })
            .toEqual({ ...SEEDED.a.look, up: TABS.page });
          // The page tab up shows its page: drawn, and on top where it sits.
          await expect
            .poll(() => pageShown(second.a, pageUrl), { timeout: 30_000 })
            .toEqual({ onTop: true, opacity: "1" });
          await expect
            .poll(() => lookOf(second.b), { timeout: 30_000 })
            .toEqual(SEEDED.b.look);

          const problems = async () =>
            (
              (
                await readJson(
                  path.join(userData, "pending-problems.json"),
                  z.object({
                    pending: z.array(
                      z.object({ count: z.number(), title: z.string() }),
                    ),
                  }),
                )
              )?.pending ?? []
            ).map(({ count, title }) => ({ count, title }));
          if (isCrash) {
            await expect
              .poll(problems, { timeout: 10_000 })
              .toEqual([
                { count: 1, title: "Instrument didn't close properly" },
              ]);
          } else {
            // Recorded as the app is ready, well before a window draws its tabs.
            expect(await problems()).toEqual([]);
          }
          await endApp(app, "SIGTERM");
          app = undefined;
          // Recorded anew as each window came up, so read once this launch
          // is over: A is in front again.
          expect(await openWindows()).toEqual(["wb", "app"]);
        } catch (error) {
          // The app logs to its file alone here, and its userData goes with
          // the test: the end of the log says what it was busy with.
          if (app) {
            console.error(`The end of the app's log:\n${await logEnd(app)}`);
          }
          throw error;
        } finally {
          pageServer.close();
          if (app) {
            await endApp(app, "SIGKILL").catch(noop);
          }
          await fs
            .rm(userData, {
              force: true,
              maxRetries: 10,
              recursive: true,
              retryDelay: 200,
            })
            .catch(noop);
        }
      },
      // Two launches and two quits, each quit allowed QUIT_LIMIT_MS.
      180_000,
    );
  }

  // What a person does all day, in one run of the finished app. It is here
  // for what only the bundle can break: which chunk a route loads when it is
  // first used, the agent's process and the shell's as files of their own, and
  // main starting the agent's again. What each step gets right is the unit
  // tests' to check.
  it("moves files, opens a page and answers a chat, through a crash of the agent's process", async () => {
    const root = await fs.mkdtemp(
      path.join(tmpdir(), `${APP_EXECUTABLE}-smoke-everyday-`),
    );
    // The app puts a test copy's home folder beside its data, so both go
    // with `root`.
    const userData = path.join(root, "data");
    const files = path.join(root, "files");
    const machine = path.join(userData, "machine", "default");
    await fs.mkdir(machine, { recursive: true });
    // For `__studioDebug.rpc`, as in the restore cases.
    await fs.writeFile(
      path.join(machine, "preferences.json"),
      JSON.stringify({ developerMode: true }),
    );
    await fs.mkdir(path.join(files, "Trips"), { recursive: true });
    await fs.writeFile(path.join(files, "draft.txt"), "Packing list");
    await fs.writeFile(path.join(files, "map.txt"), "Map");

    const pageServer = await servePage();
    const model = await startModelStub([
      {
        input: { command: "sqlite3 :memory: 'select 6 * 7' > answer.txt" },
        tool: "bash",
      },
      "First reply from the stand-in",
      "Second reply from the stand-in",
    ]);
    const executablePath = await resolveExecutablePath(distPath);
    // What each step took, printed as one line for
    // docs/follow-ups/everyday-smoke-test-time.md.
    const took: string[] = [];
    let stepAt = performance.now();
    const stepDone = (step: string) => {
      const now = performance.now();
      took.push(`${step} ${Math.round(now - stepAt)}ms`);
      stepAt = now;
    };
    let app: LaunchedApp | undefined;
    try {
      app = await launchApp(executablePath, userData);
      stepDone("connect");
      const launched = app;
      await expect
        .poll(() => appWindows(launched).length, { timeout: 30_000 })
        .toBe(1);
      const [window] = appWindows(launched);
      if (!window) {
        throw new Error("The app window closed as it came up");
      }
      const composer = window.getByRole("textbox", {
        name: "Talk to Instrument",
      });
      await composer.waitFor({ timeout: 30_000 });
      // The window comes up ahead of the agent's process.
      await expect
        .poll(async () => (await runningProcesses(window)).host, {
          timeout: 30_000,
        })
        .toBeDefined();
      const before = await runningProcesses(window);
      expect(before.main).toBe(launched.child.pid);
      stepDone("window");

      // The Files tab's own routes: a file and a folder renamed, then one
      // file moved and another copied into the folder.
      await debugRpc(window, "files.rename", {
        name: "packing.txt",
        path: path.join(files, "draft.txt"),
      });
      await debugRpc(window, "files.rename", {
        name: "Lisbon",
        path: path.join(files, "Trips"),
      });
      await debugRpc(window, "files.moveInto", {
        folder: path.join(files, "Lisbon"),
        paths: [path.join(files, "packing.txt")],
      });
      await debugRpc(window, "files.copyInto", {
        folder: path.join(files, "Lisbon"),
        paths: [path.join(files, "map.txt")],
      });
      expect((await fs.readdir(files, { recursive: true })).sort()).toEqual([
        "Lisbon",
        path.join("Lisbon", "map.txt"),
        path.join("Lisbon", "packing.txt"),
        "map.txt",
      ]);
      stepDone("files");

      // An address typed into the new tab opens its page there.
      await composer.fill(pageServer.url);
      await window.getByRole("option", { name: /^Go to / }).waitFor();
      await composer.press("Enter");
      await expect
        .poll(() => pageShown(window, pageServer.url), { timeout: 30_000 })
        .toEqual({ onTop: true, opacity: "1" });
      stepDone("page");

      // The stand-in is added as a person adds a provider of their own, which
      // on Linux takes a keyring for its key, and a new tab's box offers it
      // before anything is sent.
      await registerStub(
        (route, input) => debugRpc(window, route, input),
        model,
        "Smoke test stand-in",
      );
      await window
        .getByRole("button", { exact: true, name: "New Tab" })
        .press("Enter");
      await window
        .getByRole("combobox", { name: "Model" })
        .filter({ hasText: "Stand In" })
        .waitFor();
      const say = async (words: string, reply: string) => {
        await composer.fill(words);
        await composer.press("Enter");
        await window
          .getByRole("log")
          .getByText(reply, { exact: true })
          .waitFor({ timeout: 30_000 });
      };
      await say("What is six times seven?", "First reply from the stand-in");
      // In the chat's work folder, which the app names.
      const home = `${userData}-home`;
      const answers = (await fs.readdir(home, { recursive: true })).filter(
        (file) => path.basename(file) === "answer.txt",
      );
      expect(
        await Promise.all(
          answers.map(async (file) =>
            (await fs.readFile(path.join(home, file), "utf8")).trim(),
          ),
        ),
        "what the chat's command wrote",
      ).toEqual(["42"]);
      expect(await runningProcesses(window), "none ended").toEqual(before);
      stepDone("chat");

      // A crash of the agent's process, with the app and the chat left up.
      if (before.host === undefined) {
        throw new Error("No agent's process to end");
      }
      process.kill(before.host, "SIGKILL");
      await expect
        .poll(
          async () => {
            const { host } = await runningProcesses(window);
            return host !== undefined && host !== before.host;
          },
          { timeout: 30_000 },
        )
        .toBe(true);
      const after = await runningProcesses(window);
      await say("And again?", "Second reply from the stand-in");
      expect(after.main).toBe(before.main);
      expect(await runningProcesses(window), "none ended again").toEqual(after);
      stepDone("crash");
    } catch (error) {
      if (app) {
        console.error(`The end of the app's log:\n${await logEnd(app)}`);
      }
      throw error;
    } finally {
      console.log(`Everyday steps: ${took.join(", ")}`);
      pageServer.close();
      await model.close();
      if (app) {
        // Quitting is the restore cases' to check.
        await endApp(app, "SIGKILL").catch(noop);
      }
      await fs
        .rm(root, {
          force: true,
          maxRetries: 10,
          recursive: true,
          retryDelay: 200,
        })
        .catch(noop);
    }
  }, 120_000);
});

/** A page served on this computer, so it loads offline on every system. */
async function servePage() {
  const server = createHttpServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<title>Smoke page</title><body>Smoke page</body>");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    close: () => server.close(),
    url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/`,
  };
}

/** Tab group ids, as `newGroupKey` makes them. */
const GROUPS = {
  a1: "group:7d1f3c2a-5b6e-4c8d-9a0f-1e2d3c4b5a61",
  a2: "group:7d1f3c2a-5b6e-4c8d-9a0f-1e2d3c4b5a62",
  b1: "group:7d1f3c2a-5b6e-4c8d-9a0f-1e2d3c4b5a63",
};

/** Tab ids, as `newTabId` makes them. */
const TABS = {
  apps: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A01",
  page: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A02",
  chat: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A03",
  browser: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A04",
  appsB: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A05",
  browserB: "tab_01KB2Q8V4N6X3M0R5T7W9Y1A06",
};

/**
 * Two windows as a launch finds them: A (`app`, the first window's id) with
 * two groups, the first holding a screen, a browser page and a chat; B with
 * one group of two screens, in front. What each should draw, by its sidebar's
 * rows, the group up, that group's strip and the tab up in it.
 */
const SEEDED = {
  a: {
    look: {
      groupUp: GROUPS.a1,
      rows: [GROUPS.a1, GROUPS.a2],
      strip: [TABS.apps, TABS.page, TABS.chat],
      up: TABS.apps,
    },
  },
  b: {
    look: {
      groupUp: GROUPS.b1,
      rows: [GROUPS.b1],
      strip: [TABS.appsB, TABS.browserB],
      up: TABS.browserB,
    },
  },
};

/** Writes the two windows into a userData no launch has opened yet, under the keys an earlier build kept tabs in, which the launch moves (`tab-ids-migration.ts`). */
async function seedRestoreState(userData: string, pageUrl: string) {
  const machine = path.join(userData, "machine", "default");
  const kept = path.join(machine, "window");
  await fs.mkdir(path.join(kept, "windows"), { recursive: true });
  const screen = (id: string, href: string) => ({ href, id, kind: "screen" });
  const group = (tabs: object[], up: string) => ({
    focused: 0,
    sides: [{ tabs, up }],
  });
  // A window's own tab shows one group, by its address.
  const windowFile = (groups: string[], tabId: string) => ({
    "app-tabs.v2": {
      recentlyClosed: [],
      selectedId: tabId,
      tabs: [
        {
          id: tabId,
          pathname: `/chats?group=${encodeURIComponent(groups[0] ?? "")}`,
        },
      ],
    },
    "tab-group-list.v2": groups,
  });
  const files: [string, unknown][] = [
    [
      path.join(kept, "groups.json"),
      {
        [`tab-groups.v3/${GROUPS.a1}`]: group(
          [
            screen(TABS.apps, "/apps"),
            {
              id: TABS.page,
              kind: "page",
              openedAt: 1,
              title: "Smoke page",
              url: pageUrl,
            },
            screen(TABS.chat, "/chats/restored-chat"),
          ],
          TABS.apps,
        ),
        [`tab-groups.v3/${GROUPS.a2}`]: group(
          [screen(TABS.browser, "/browser")],
          TABS.browser,
        ),
        [`tab-groups.v3/${GROUPS.b1}`]: group(
          [screen(TABS.appsB, "/apps"), screen(TABS.browserB, "/browser")],
          TABS.browserB,
        ),
      },
    ],
    [
      path.join(kept, "windows", "app.json"),
      windowFile(
        [GROUPS.a1, GROUPS.a2],
        "7d1f3c2a-5b6e-4c8d-9a0f-1e2d3c4b5aa0",
      ),
    ],
    [
      path.join(kept, "windows", "wb.json"),
      windowFile([GROUPS.b1], "7d1f3c2a-5b6e-4c8d-9a0f-1e2d3c4b5ab0"),
    ],
    [
      path.join(kept, "window-state.json"),
      {
        openIds: ["app", "wb"],
        windows: {
          app: { bounds: { height: 700, width: 1000, x: 80, y: 80 } },
          wb: { bounds: { height: 700, width: 1000, x: 240, y: 160 } },
        },
      },
    ],
    // For `__studioDebug.rpc`, which reaches main's own window order.
    [path.join(machine, "preferences.json"), { developerMode: true }],
  ];
  for (const [file, value] of files) {
    await fs.writeFile(file, JSON.stringify(value));
  }
}

interface LaunchedApp {
  browser: Browser;
  child: ReturnType<typeof spawn>;
  exited: Promise<void>;
  userData: string;
}

/** The packaged app on a userData of the test's, attached over CDP. */
async function launchApp(
  executablePath: string,
  userData: string,
): Promise<LaunchedApp> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const port = await freePort();
  const child = spawn(
    executablePath,
    [
      ...(process.platform === "linux"
        ? ["--no-sandbox", "--disable-gpu"]
        : []),
      // An unsigned build asks the login keychain for its Safe Storage item,
      // on the screen of whoever runs it, and answers nothing until then.
      ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
      `--remote-debugging-port=${port}`,
    ],
    {
      env: {
        ...env,
        INSTRUMENT_TEST_COPY: userData,
        SKIP_ONBOARDING: "true",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
  child.stderr.on("data", (data: Buffer) => {
    console.error(data.toString("utf8"));
  });
  return {
    browser: await connectWhenListening(port, 60_000),
    child,
    exited,
    userData,
  };
}

/**
 * How long a quit may take before it is forced. GitHub's 4-core Intel Mac
 * runner, with no GPU, has taken more than ten seconds to tear down after the
 * restore cases; a quit over `SLOW_QUIT_MS` passes with a warning.
 */
const QUIT_LIMIT_MS = 30_000;
const SLOW_QUIT_MS = 10_000;

/** The last lines of the app's log, which it writes to its file alone here. */
async function logEnd(app: LaunchedApp) {
  const log = await fs
    .readFile(path.join(app.userData, "logs", "main.log"), "utf8")
    .catch(() => "");
  return log.split("\n").slice(-60).join("\n");
}

/**
 * Ends the app with a signal and waits for it to go. Fails when it died of a
 * crash of its own, or when a quit had to be forced after `QUIT_LIMIT_MS`.
 */
async function endApp(app: LaunchedApp, signal: "SIGKILL" | "SIGTERM") {
  await disconnect(app.browser);
  const { child } = app;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill(signal);
  }
  let isForced = false;
  const startedAt = performance.now();
  const timer = setTimeout(() => {
    isForced = true;
    child.kill("SIGKILL");
  }, QUIT_LIMIT_MS);
  await app.exited;
  clearTimeout(timer);
  const quitMs = Math.round(performance.now() - startedAt);
  if (
    ["SIGABRT", "SIGBUS", "SIGILL", "SIGSEGV"].includes(
      child.signalCode ?? "",
    ) ||
    [132, 134, 135, 139].includes(child.exitCode ?? 0)
  ) {
    throw new Error(
      `The app crashed on its own: ${String(child.signalCode ?? child.exitCode)}`,
    );
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the timer while the exit was awaited
  if (isForced) {
    // The app logs to its file alone here, and its userData goes with the
    // test, so the end of the log is what says where the quit stood.
    throw new Error(
      `The app was still running ${QUIT_LIMIT_MS / 1000} seconds after ${signal}. The end of its log:\n${await logEnd(app)}`,
    );
  }
  if (quitMs > SLOW_QUIT_MS) {
    console.warn(`The app took ${quitMs} ms to quit after ${signal}`);
  }
}

const appWindows = (app: LaunchedApp) =>
  app.browser
    .contexts()
    .flatMap((context) => context.pages())
    .filter((page) => isAppWindow(page.url()));

/** The app windows A and B, told apart by the tab groups each was handed. */
async function windowsByGroup(app: LaunchedApp, count: number) {
  await expect
    .poll(() => appWindows(app).length, { timeout: 30_000 })
    .toBe(count);
  const byGroup = new Map<string, Page>();
  for (const page of appWindows(app)) {
    const groups = await page.evaluate(
      () => window.api.keptState?.initial.window?.["tab-group-list.v3"],
    );
    byGroup.set(z.array(z.string()).safeParse(groups).data?.[0] ?? "", page);
  }
  const a = byGroup.get(GROUPS.a1);
  const b = byGroup.get(GROUPS.b1);
  if (!a || !b) {
    throw new Error(
      `Windows by first group: ${[...byGroup.keys()].join(", ")}`,
    );
  }
  return { a, b };
}

/** What a window draws: its sidebar's rows, the group up, that group's strip and the tab up in it. */
function lookOf(page: Page) {
  return page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll(selector)];
    return {
      groupUp:
        document
          .querySelector("[data-group-row][data-up]")
          ?.getAttribute("data-group-row") ?? null,
      rows: all("[data-group-row]").map((row) =>
        row.getAttribute("data-group-row"),
      ),
      strip: all("[data-group-up] [data-group-tabs] [data-tab-key]").map(
        (tab) => tab.getAttribute("data-tab-key"),
      ),
      up:
        document
          .querySelector("[data-group-up] [data-group-side]")
          ?.getAttribute("data-tab-up") ?? null,
    };
  });
}

/**
 * How the page at `url` shows in the window: its guest's opacity (a parked
 * guest is all but transparent) and whether it is what the window has on top
 * at its middle, which anything drawn over it takes.
 */
function pageShown(page: Page, url: string) {
  return page.evaluate((src) => {
    // oxlint-disable-next-line studio/no-raw-webview -- reads the packaged window's DOM from outside the app, where the pool's handles don't reach
    const webview = [...document.querySelectorAll("webview")].find(
      (element) => element.getAttribute("src") === src,
    );
    if (!webview?.parentElement) {
      return null;
    }
    const box = webview.getBoundingClientRect();
    const top = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return {
      onTop: top !== null && webview.parentElement.contains(top),
      opacity: getComputedStyle(webview.parentElement).opacity,
    };
  }, url);
}

/** Calls a main-process route as the window would, which Developer Mode opens to a script. */
function debugRpc(page: Page, route: string, input?: unknown) {
  return page.evaluate(
    ([name, value]) => {
      if (!window.__studioDebug) {
        throw new Error("No debug bridge in this window");
      }
      return window.__studioDebug.rpc(name, value);
    },
    [route, input] as const,
  );
}

/** The pids of main and of the agent's process, as main lists its own; `host` is undefined while none is up. */
async function runningProcesses(page: Page) {
  const processes = z
    .array(
      z.object({
        name: z.string().optional(),
        pid: z.number(),
        type: z.string(),
      }),
    )
    .parse(await debugRpc(page, "debug.processMemory"));
  return {
    host: processes.find(({ name }) => name?.startsWith("Instrument Workspace"))
      ?.pid,
    main: processes.find(({ type }) => type === "Browser")?.pid,
  };
}

/** A JSON file's contents, or undefined while it is missing, half written or not of that shape. */
async function readJson<T extends z.ZodType>(
  file: string,
  schema: T,
): Promise<undefined | z.output<T>> {
  try {
    return schema.safeParse(JSON.parse(await fs.readFile(file, "utf8"))).data;
  } catch {
    return undefined;
  }
}
