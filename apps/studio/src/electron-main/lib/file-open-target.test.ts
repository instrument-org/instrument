import { APP_BUNDLE_ID } from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PROMISIFY_CUSTOM = Symbol.for("nodejs.util.promisify.custom");

// Matches SAVE_DEBOUNCE_MS in the module under test.
const SAVE_DEBOUNCE_MS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-01-01T00:00:00Z").getTime();
// Matches CACHE_VERSION in the cache store.
const CACHE_VERSION = 11;

interface ExecCall {
  args: string[];
  file: string;
  script: string;
}

interface SavedCache {
  candidates: Record<
    string,
    { resolvedAt: number; value: { bundleId: string }[] }
  >;
  icons: Record<string, { resolvedAt: number }>;
  targets: Record<string, { resolvedAt: number }>;
  version: number;
}

const execCalls: ExecCall[] = [];
let concurrentExecs = 0;
let peakConcurrentExecs = 0;
let execImpl: (call: ExecCall) => Promise<string>;
let fileIconImpl: () => Promise<{ name: string }>;

vi.mock("node:child_process", () => {
  const execFile = (() => {
    throw new Error("only the promisified form is used");
  }) as unknown as Record<symbol, unknown>;
  // `promisify` defers to this when present, and it is what resolves to the
  // `{ stdout }` shape the module reads.
  execFile[PROMISIFY_CUSTOM] = async (file: string, args: string[]) => {
    const call = { args, file, script: args[3] ?? "" };
    execCalls.push(call);
    concurrentExecs++;
    peakConcurrentExecs = Math.max(peakConcurrentExecs, concurrentExecs);
    try {
      return { stderr: "", stdout: await execImpl(call) };
    } finally {
      concurrentExecs--;
    }
  };
  return { execFile };
});

// What the Mac module is asked, by kind: the apps that open a file, the app
// that opens a file or URL by default, an app's icon, and where the app with
// a bundle id is.
type MacKind = "bundle" | "candidates" | "icon" | "target";

interface MacCall {
  arg: string;
  kind: MacKind;
}

interface MacApp {
  appName: string;
  appPath: string;
  bundleId: string;
}

interface MacAnswers {
  bundle: (bundleId: string) => Promise<string | undefined>;
  candidates: (filePath: string) => Promise<{
    apps: (MacApp & { background: boolean })[];
    defaultPath: string;
  }>;
  icon: (appPath: string) => Promise<Buffer | null>;
  target: (target: string) => Promise<MacApp | null>;
}

const macCalls: MacCall[] = [];
let macAnswers: MacAnswers;
/** When each app was last opened, by bundle id, for the ones with a date. */
const lastOpened: Record<string, number> = {};

function macCall(kind: MacKind, arg: string): Promise<unknown> {
  macCalls.push({ arg, kind });
  return macAnswers[kind](arg);
}

vi.mock("./mac-native", () => ({
  appForBundleId: (bundleId: string) => macCall("bundle", bundleId),
  appLastOpened: (bundleId: string) => Promise.resolve(lastOpened[bundleId]),
  defaultApp: (target: string) => macCall("target", target),
  fileIcon: (appPath: string) => macCall("icon", appPath),
  openWithApps: (filePath: string) => macCall("candidates", filePath),
}));

// Stores what it is handed under its decoded text, so an icon reads back as
// what was drawn.
vi.mock("./app-protocol", () => ({
  storeFileOpenIcon: (base64: string) =>
    Promise.resolve(
      base64 ? `icon://${Buffer.from(base64, "base64").toString()}` : null,
    ),
  storeFileOpenNativeImage: (image: { name: string }) =>
    Promise.resolve(`native://${image.name}`),
  storeFileOpenSvgIcon: (svg: Buffer) =>
    Promise.resolve(`svg://${svg.toString("utf8")}`),
}));

let userDataDir: string;
// The icon style in System Settings; empty is macOS's default.
let iconTheme = "";

vi.mock("electron", () => ({
  app: {
    getFileIcon: () => fileIconImpl(),
    getPath: (name: string) =>
      name === "userData" ? userDataDir : os.tmpdir(),
  },
  nativeTheme: { shouldUseDarkColors: false },
  systemPreferences: {
    getUserDefault: (key: string) =>
      key === "AppleIconAppearanceTheme" ? iconTheme : "",
  },
}));

// The module short-circuits every non-macOS platform, so the suite has to look
// like macOS regardless of where it runs.
const originalPlatform = process.platform;

function cachePath() {
  return path.join(userDataDir, "file-open-targets.json");
}

// The module's answer listing `apps`, the one flagged default as the app
// that opens the file.
function openWith(apps: (MacApp & { isDefault: boolean })[]) {
  return Promise.resolve({
    apps: apps.map(({ isDefault: _isDefault, ...app }) => ({
      ...app,
      background: false,
    })),
    defaultPath: apps.find((app) => app.isDefault)?.appPath ?? "",
  });
}

// Each extension resolves to its own app plus one shared app, so tests can tell
// per-file-type work apart from per-app work.
function candidatesFor(filePath: string) {
  const ext = path.extname(filePath).replace(".", "");
  return openWith([
    {
      appName: `Editor ${ext}`,
      appPath: `/Applications/Editor-${ext}.app`,
      bundleId: `com.example.editor.${ext}`,
      isDefault: true,
    },
    {
      appName: "Shared Viewer",
      appPath: "/Applications/Shared.app",
      bundleId: "com.example.shared",
      isDefault: false,
    },
    {
      appName: "Instruments",
      appPath: "/Applications/Instruments.app",
      bundleId: "com.apple.dt.Instruments",
      isDefault: false,
    },
    {
      appName: "Numbers",
      appPath: "/Applications/Numbers.app",
      bundleId: "com.apple.iWork.Numbers",
      isDefault: false,
    },
  ]);
}

// An app's icon, drawn as the text naming it.
function iconFor(appPath: string) {
  return Promise.resolve(Buffer.from(`png-for-${path.basename(appPath)}`));
}

const DEFAULT_MAC_ANSWERS: MacAnswers = {
  bundle: () => Promise.resolve(undefined),
  candidates: candidatesFor,
  icon: iconFor,
  target: () =>
    Promise.resolve({
      appName: "Editor.app",
      appPath: "/Applications/Editor.app",
      bundleId: "",
    }),
};

// Every question to the Mac module fails, as a lookup the system refuses.
const FAILING_MAC_ANSWERS: MacAnswers = {
  bundle: () => Promise.reject(new Error("lookup failed")),
  candidates: () => Promise.reject(new Error("lookup failed")),
  icon: () => Promise.reject(new Error("lookup failed")),
  target: () => Promise.reject(new Error("lookup failed")),
};

function callsOfKind(kind: MacKind) {
  return macCalls.filter((call) => call.kind === kind);
}

// The real `fs.writeFile`, under the spy that records the module's saves.
const writeFile = fs.writeFile.bind(fs);
// Each write of the cache file started in this test.
let cacheWrites: Promise<void>[] = [];

// Fires the debounced save, then waits for its `fs.writeFile` to finish. That
// write is real I/O the fake clock cannot flush, and it takes as long as the
// disk does.
async function flushSave() {
  const started = cacheWrites.length;
  await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
  const saves = cacheWrites.slice(started);
  if (saves.length === 0) {
    throw new Error("no cache save was scheduled");
  }
  await Promise.all(saves);
}

async function importModule() {
  vi.resetModules();
  return import("./file-open-target");
}

// JSON.parse yields `any`, and the point of these tests is to assert against
// the on-disk shape rather than to re-derive it from the store's types.
async function readCache() {
  return JSON.parse(await fs.readFile(cachePath(), "utf8")) as SavedCache;
}

function setPlatform(value: string) {
  Object.defineProperty(process, "platform", { value });
}

// Waits until nothing new has been asked of the Mac module or a helper
// process for several turns.
// Background refreshes are fire-and-forget with no completion signal, so a
// fixed number of turns is a guess that holds on an idle machine and fails
// under load. This waits for the work itself to stop instead.
async function waitForBackgroundWork() {
  let seen = -1;
  let quietTurns = 0;
  for (let turn = 0; turn < 500 && quietTurns < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
    const asked = macCalls.length + execCalls.length;
    if (asked === seen) {
      quietTurns++;
    } else {
      seen = asked;
      quietTurns = 0;
    }
  }
}

// Icons kept in macOS's default style, as `macIconStyle` names it.
async function writeCache(payload: object) {
  await fs.writeFile(
    cachePath(),
    JSON.stringify({ iconStyle: "||||", ...payload }),
    "utf8",
  );
}

beforeEach(async () => {
  cacheWrites = [];
  vi.spyOn(fs, "writeFile").mockImplementation((file, data, options) => {
    const write = writeFile(file, data, options);
    if (file === cachePath()) {
      cacheWrites.push(write);
    }
    return write;
  });
  execCalls.length = 0;
  macCalls.length = 0;
  concurrentExecs = 0;
  peakConcurrentExecs = 0;
  iconTheme = "";
  setPlatform("darwin");
  userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "file-open-target-"));
  macAnswers = { ...DEFAULT_MAC_ANSWERS };
  execImpl = () => Promise.reject(new Error("no helper process expected"));
  fileIconImpl = () => Promise.reject(new Error("no file icon"));
  // Only the clock the module reads is faked. `setImmediate` stays real so
  // tests can still yield a genuine event-loop turn, which is what the
  // debounced save's `fs.writeFile` and the background refreshes need.
  //
  // Every test needs this, not just the ones that assert on timing: the module
  // resolves its cache path lazily at write time from a userData directory that
  // changes per test, so a real one-second save timer outliving its test would
  // write one test's cache into the next test's directory. Discarding pending
  // fake timers at teardown makes that impossible.
  vi.useFakeTimers({
    now: NOW,
    toFake: ["Date", "clearTimeout", "setTimeout"],
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPlatform(originalPlatform);
  await fs.rm(userDataDir, { force: true, recursive: true });
});

describe("getFileOpenCandidates", () => {
  it("drops excluded apps and pairs the rest with rendered icons", async () => {
    const { getFileOpenCandidates } = await importModule();

    expect(await getFileOpenCandidates("/tasks/a/notes.md"))
      .toMatchInlineSnapshot(`
        [
          {
            "appName": "Editor md",
            "appPath": "/Applications/Editor-md.app",
            "iconUrl": "icon://png-for-Editor-md.app",
            "isDefault": true,
          },
          {
            "appName": "Shared Viewer",
            "appPath": "/Applications/Shared.app",
            "iconUrl": "icon://png-for-Shared.app",
            "isDefault": false,
          },
        ]
      `);
  });

  it("keeps a restricted app for the types it does open", async () => {
    const { getFileOpenCandidates } = await importModule();

    const candidates = await getFileOpenCandidates("/tasks/a/rows.csv");

    expect(candidates.map(({ appName }) => appName)).toMatchInlineSnapshot(`
      [
        "Editor csv",
        "Shared Viewer",
        "Numbers",
      ]
    `);
  });

  it("never filters out the app the system opens the file with", async () => {
    const { getFileOpenCandidates } = await importModule();
    macAnswers.candidates = () =>
      openWith([
        {
          appName: "Numbers",
          appPath: "/Applications/Numbers.app",
          bundleId: "com.apple.iWork.Numbers",
          isDefault: true,
        },
        {
          appName: "Shared Viewer",
          appPath: "/Applications/Shared.app",
          bundleId: "com.example.shared",
          isDefault: false,
        },
      ]);

    // Numbers is restricted away from .md, but it is this file's default, so
    // dropping it would leave the menu disagreeing with the button beside it.
    const candidates = await getFileOpenCandidates("/tasks/a/notes.md");

    expect(candidates.map(({ appName }) => appName)).toMatchInlineSnapshot(`
      [
        "Numbers",
        "Shared Viewer",
      ]
    `);
  });

  it("drops apps no one opens a document with, unless the system's choice", async () => {
    const { getFileOpenCandidates } = await importModule();
    const app = (name: string, appPath: string, background = false) => ({
      appName: `${name}.app`,
      appPath,
      background,
      bundleId: `com.example.${name.toLowerCase()}`,
    });
    macAnswers.candidates = () =>
      Promise.resolve({
        apps: [
          app("Agent", "/Applications/Agent.app", true),
          app("Viewer", "/Applications/Viewer.app"),
          app("Menu", "/Applications/Menu.app", true),
          app("Helper", "/Applications/Host.app/Contents/Helper.app"),
          app("Cached", "/Users/me/Library/Caches/Cached.app"),
          app("Unpacked", "/repo/node_modules/x/Unpacked.app"),
          // A second copy of an app already listed.
          app("Viewer", "/Applications/Old/Viewer.app"),
        ],
        defaultPath: "/Applications/Agent.app",
      });

    const candidates = await getFileOpenCandidates("/tasks/a/notes.md");

    expect(candidates.map(({ appName }) => appName)).toMatchInlineSnapshot(`
      [
        "Agent",
        "Viewer",
      ]
    `);
  });

  it("caps the list so one promiscuous file type can't fill the menu", async () => {
    const { getFileOpenCandidates } = await importModule();
    macAnswers.candidates = () =>
      openWith(
        Array.from({ length: 40 }, (_unused, index) => ({
          appName: `App ${index}`,
          appPath: `/Applications/App-${index}.app`,
          bundleId: `com.example.app${index}`,
          isDefault: index === 0,
        })),
      );

    expect(await getFileOpenCandidates("/tasks/a/notes.md")).toHaveLength(16);
  });

  it("rejects when the lookup fails instead of reporting no apps", async () => {
    const { getFileOpenCandidates } = await importModule();
    macAnswers = FAILING_MAC_ANSWERS;

    await expect(
      getFileOpenCandidates("/tasks/a/notes.md"),
    ).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: lookup failed]`);
  });

  it("retries a failed lookup on the next request", async () => {
    const { getFileOpenCandidates } = await importModule();
    macAnswers = FAILING_MAC_ANSWERS;
    await expect(getFileOpenCandidates("/tasks/a/notes.md")).rejects.toThrow();

    const failures = macCalls.length;
    macAnswers = { ...DEFAULT_MAC_ANSWERS };

    expect(await getFileOpenCandidates("/tasks/a/notes.md")).toHaveLength(2);
    expect(macCalls.length).toBeGreaterThan(failures);
  });

  it("renders each app's icon once across file types that share it", async () => {
    const { getFileOpenCandidates } = await importModule();

    await getFileOpenCandidates("/tasks/a/notes.md");
    await getFileOpenCandidates("/tasks/a/data.json");

    expect(callsOfKind("icon").map(({ arg }) => arg)).toMatchInlineSnapshot(`
      [
        "/Applications/Editor-md.app",
        "/Applications/Shared.app",
        "/Applications/Editor-json.app",
      ]
    `);
  });

  it("reuses one lookup for every file of the same type", async () => {
    const { getFileOpenCandidates } = await importModule();

    await Promise.all([
      getFileOpenCandidates("/tasks/a/one.md"),
      getFileOpenCandidates("/tasks/a/two.md"),
      getFileOpenCandidates("/tasks/b/three.md"),
    ]);

    expect(callsOfKind("candidates")).toHaveLength(1);
  });

  it("keeps the whole list when only icon rendering fails", async () => {
    const { getFileOpenCandidates } = await importModule();
    macAnswers.icon = () => Promise.reject(new Error("icon render failed"));

    const candidates = await getFileOpenCandidates("/tasks/a/notes.md");

    expect(candidates.map(({ appName, iconUrl }) => ({ appName, iconUrl })))
      .toMatchInlineSnapshot(`
      [
        {
          "appName": "Editor md",
          "iconUrl": null,
        },
        {
          "appName": "Shared Viewer",
          "iconUrl": null,
        },
      ]
    `);
  });

  it("returns nothing on platforms without a portable enumeration", async () => {
    setPlatform("win32");
    const { getFileOpenCandidates } = await importModule();

    expect(await getFileOpenCandidates("/tasks/a/notes.md")).toEqual([]);
    expect(macCalls).toHaveLength(0);
    expect(execCalls).toHaveLength(0);
  });
});

describe("getFileOpenTarget", () => {
  it("resolves the default app and its icon", async () => {
    const { getFileOpenTarget } = await importModule();

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toMatchInlineSnapshot(`
      {
        "appName": "Editor",
        "iconUrl": "icon://png-for-Editor.app",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("names the next app when the system would open the file in Instrument", async () => {
    const { getFileOpenTarget } = await importModule();
    macAnswers.target = () =>
      Promise.resolve({
        appName: "Instrument.app",
        appPath: "/Applications/Instrument.app",
        bundleId: APP_BUNDLE_ID,
      });

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toMatchInlineSnapshot(`
      {
        "appName": "Editor md",
        "iconUrl": "icon://png-for-Editor-md.app",
        "launchAppPath": "/Applications/Editor-md.app",
        "opensUnnamed": false,
      }
    `);
  });

  it("asks the system again when asked fresh, and keeps that answer", async () => {
    const { getFileOpenTarget } = await importModule();
    await getFileOpenTarget("/tasks/a/notes.md");
    // Instrument became the default for the type after the answer was kept.
    macAnswers.target = () =>
      Promise.resolve({
        appName: "Instrument.app",
        appPath: "/Applications/Instrument.app",
        bundleId: APP_BUNDLE_ID,
      });

    expect(
      (await getFileOpenTarget("/tasks/a/notes.md", { fresh: true }))
        .launchAppPath,
    ).toBe("/Applications/Editor-md.app");
    expect((await getFileOpenTarget("/tasks/b/other.md")).appName).toBe(
      "Editor md",
    );
  });

  it("offers a plain Open when the system's choice is a helper not worth naming", async () => {
    const { getFileOpenTarget } = await importModule();
    macAnswers.target = () =>
      Promise.resolve({
        appName: "DiskImageMounter.app",
        appPath: "/System/Library/CoreServices/DiskImageMounter.app",
        bundleId: "com.apple.DiskImageMounter",
      });

    expect(await getFileOpenTarget("/tasks/a/App.dmg")).toMatchInlineSnapshot(`
      {
        "appName": null,
        "iconUrl": null,
        "launchAppPath": null,
        "opensUnnamed": true,
      }
    `);
  });

  it("reuses one lookup for every file of the same type", async () => {
    const { getFileOpenTarget } = await importModule();

    await getFileOpenTarget("/tasks/a/one.md");
    await getFileOpenTarget("/tasks/b/two.md");

    expect(callsOfKind("target")).toHaveLength(1);
  });

  it("resolves extension-less files per path, for the session only", async () => {
    const { getFileOpenTarget } = await importModule();

    await getFileOpenTarget("/tasks/a/Makefile");
    await getFileOpenTarget("/tasks/a/Makefile");
    await getFileOpenTarget("/tasks/a/LICENSE");

    expect(callsOfKind("target")).toHaveLength(2);
    // Nothing keyed by a full path may reach disk: it can never be reused.
    await expect(readCache()).rejects.toThrow();
  });

  it("falls back to the file-type icon when no app is associated", async () => {
    const { getFileOpenTarget } = await importModule();
    macAnswers.target = () => Promise.resolve(null);
    fileIconImpl = () => Promise.resolve({ name: "file-type" });

    expect(await getFileOpenTarget("/tasks/a/notes.xyz"))
      .toMatchInlineSnapshot(`
        {
          "appName": null,
          "iconUrl": "native://file-type",
          "launchAppPath": null,
          "opensUnnamed": false,
        }
      `);
  });

  it("returns a fallback target rather than rejecting when the lookup fails", async () => {
    const { getFileOpenTarget } = await importModule();
    macAnswers = FAILING_MAC_ANSWERS;
    fileIconImpl = () => Promise.resolve({ name: "file-type" });

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toMatchInlineSnapshot(`
      {
        "appName": null,
        "iconUrl": "native://file-type",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("retries a failed target lookup on the next request", async () => {
    const { getFileOpenTarget } = await importModule();
    macAnswers = FAILING_MAC_ANSWERS;
    await getFileOpenTarget("/tasks/a/notes.md");

    macAnswers = { ...DEFAULT_MAC_ANSWERS };

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toEqual({
      appName: "Editor",
      iconUrl: "icon://png-for-Editor.app",
      launchAppPath: null,
      opensUnnamed: false,
    });
  });
});

describe("getBrowserOpenTarget", () => {
  it("names the app the system opens an https URL with", async () => {
    macAnswers.target = (target) =>
      Promise.resolve(
        target.startsWith("https:")
          ? {
              appName: "Safari.app",
              appPath: "/Applications/Safari.app",
              bundleId: "com.apple.Safari",
            }
          : null,
      );
    const { getBrowserOpenTarget } = await importModule();

    expect(await getBrowserOpenTarget()).toMatchInlineSnapshot(`
      {
        "appName": "Safari",
        "iconUrl": "icon://png-for-Safari.app",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
    await getBrowserOpenTarget();
    expect(callsOfKind("target")).toHaveLength(1);
  });

  it("names no browser when the default one is Instrument", async () => {
    macAnswers.target = () =>
      Promise.resolve({
        appName: "Instrument.app",
        appPath: "/Applications/Instrument.app",
        bundleId: APP_BUNDLE_ID,
      });
    const { getBrowserOpenTarget } = await importModule();

    const target = await getBrowserOpenTarget();

    expect(target.appName).toBeNull();
  });

  it("names no browser rather than rejecting when the lookup fails", async () => {
    macAnswers = FAILING_MAC_ANSWERS;
    const { getBrowserOpenTarget } = await importModule();

    expect(await getBrowserOpenTarget()).toMatchInlineSnapshot(`
      {
        "appName": null,
        "iconUrl": null,
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("keeps the browser apart from every file type in the cache", async () => {
    const { getBrowserOpenTarget, getFileOpenTarget } = await importModule();

    await getBrowserOpenTarget();
    await getFileOpenTarget("/tasks/a/page.html");
    await flushSave();

    const { targets } = await readCache();
    expect(Object.keys(targets).sort()).toEqual([".html", "https:"]);
  });
});

describe("persisted cache", () => {
  it("reuses persisted targets and candidates on the next launch", async () => {
    const first = await importModule();
    await first.getFileOpenTarget("/tasks/a/notes.md");
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    macCalls.length = 0;
    const second = await importModule();

    expect(await second.getFileOpenTarget("/tasks/b/other.md")).toEqual({
      appName: "Editor",
      iconUrl: "icon://png-for-Editor.app",
      launchAppPath: null,
      opensUnnamed: false,
    });
    expect(
      await second.getFileOpenCandidates("/tasks/b/other.md"),
    ).toHaveLength(2);
    expect(macCalls).toHaveLength(0);
  });

  it("ignores a cache file written by a different version", async () => {
    await writeCache({
      targets: {
        ".md": { resolvedAt: NOW, value: { appName: "Stale", iconUrl: null } },
      },
      version: CACHE_VERSION - 1,
    });
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/notes.md");

    expect(target.appName).toBe("Editor");
  });

  it("ignores a malformed cache file", async () => {
    await fs.writeFile(cachePath(), "{ not json", "utf8");
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/notes.md");

    expect(target.appName).toBe("Editor");
  });

  it("serves a stale target while refreshing it in the background", async () => {
    const first = await importModule();
    await first.getFileOpenTarget("/tasks/a/notes.md");
    await flushSave();

    vi.setSystemTime(NOW + 8 * DAY_MS);
    macCalls.length = 0;
    const second = await importModule();
    macAnswers.target = () =>
      Promise.resolve({
        appName: "Newer.app",
        appPath: "/Applications/Newer.app",
        bundleId: "",
      });

    // The stale value comes back immediately, without waiting on the refresh.
    const stale = await second.getFileOpenTarget("/tasks/a/notes.md");
    expect(stale.appName).toBe("Editor");

    await waitForBackgroundWork();
    const refreshed = await second.getFileOpenTarget("/tasks/a/notes.md");

    expect(callsOfKind("target")).toHaveLength(1);
    expect(refreshed.appName).toBe("Newer");
  });

  it("bounds how many targets it persists, keeping the newest", async () => {
    const targets: Record<string, unknown> = {};
    for (let i = 0; i < 300; i++) {
      targets[`.ext${i}`] = {
        // Older entries first, so trimming has a clear newest-wins ordering.
        resolvedAt: NOW - (300 - i) * 1000,
        value: {
          appName: `App ${i}`,
          iconUrl: null,
          launchAppPath: null,
          opensUnnamed: false,
        },
      };
    }
    await writeCache({ targets, version: CACHE_VERSION });

    const { getFileOpenTarget } = await importModule();
    await getFileOpenTarget("/tasks/a/notes.md");
    await flushSave();

    const saved = await readCache();
    expect(Object.keys(saved.targets)).toHaveLength(256);
    expect(saved.targets[".md"]).toBeDefined();
    expect(saved.targets[".ext299"]).toBeDefined();
    expect(saved.targets[".ext0"]).toBeUndefined();
  });

  it("persists the raw association list and curates it on every read", async () => {
    const first = await importModule();
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    // Instruments and Numbers are curated out of a Markdown menu, but they have
    // to survive on disk: curation is policy, and a policy edit has to be able
    // to surface them again without re-running any lookup.
    const saved = await readCache();
    expect(saved.candidates[".md"]?.value.map(({ bundleId }) => bundleId))
      .toMatchInlineSnapshot(`
        [
          "com.example.editor.md",
          "com.example.shared",
          "com.apple.dt.Instruments",
          "com.apple.iWork.Numbers",
        ]
      `);

    macCalls.length = 0;
    const second = await importModule();
    const candidates = await second.getFileOpenCandidates("/tasks/a/notes.md");

    expect(candidates.map(({ appName }) => appName)).toEqual([
      "Editor md",
      "Shared Viewer",
    ]);
    expect(macCalls).toHaveLength(0);
  });

  it("serves a stale candidate list while refreshing it in the background", async () => {
    const first = await importModule();
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    // Candidate lists expire a day out, well before targets and icons do.
    vi.setSystemTime(NOW + 2 * DAY_MS);
    macCalls.length = 0;
    const second = await importModule();
    macAnswers.candidates = () =>
      openWith([
        {
          appName: "Replacement",
          appPath: "/Applications/Replacement.app",
          bundleId: "com.example.replacement",
          isDefault: true,
        },
      ]);

    const stale = await second.getFileOpenCandidates("/tasks/a/notes.md");
    expect(stale.map(({ appName }) => appName)).toEqual([
      "Editor md",
      "Shared Viewer",
    ]);

    await waitForBackgroundWork();
    const refreshed = await second.getFileOpenCandidates("/tasks/a/notes.md");

    expect(refreshed.map(({ appName }) => appName)).toEqual(["Replacement"]);
  });

  it("keeps the stale candidate list when a background refresh fails", async () => {
    const first = await importModule();
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    vi.setSystemTime(NOW + 2 * DAY_MS);
    const second = await importModule();
    macAnswers = FAILING_MAC_ANSWERS;

    const stale = await second.getFileOpenCandidates("/tasks/a/notes.md");
    await waitForBackgroundWork();

    expect(stale.map(({ appName }) => appName)).toEqual([
      "Editor md",
      "Shared Viewer",
    ]);
    await expect(
      second.getFileOpenCandidates("/tasks/a/notes.md"),
    ).resolves.toHaveLength(2);
  });

  it("persists icons keyed by app path, not by file type", async () => {
    const { getFileOpenCandidates } = await importModule();
    await getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    const saved = await readCache();
    expect(Object.keys(saved.icons)).toMatchInlineSnapshot(`
      [
        "/Applications/Editor-md.app",
        "/Applications/Shared.app",
      ]
    `);
  });
});

describe("icon resolution", () => {
  it("refreshes stale icons in the background without blocking the list", async () => {
    const first = await importModule();
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await flushSave();

    vi.setSystemTime(NOW + 8 * DAY_MS);
    macCalls.length = 0;
    const second = await importModule();

    const candidates = await second.getFileOpenCandidates("/tasks/a/notes.md");

    // Served from the persisted entry, so no icon render gated the response.
    expect(candidates[0]?.iconUrl).toBe("icon://png-for-Editor-md.app");
    await waitForBackgroundWork();
    expect(callsOfKind("icon").map(({ arg }) => arg)).toEqual([
      "/Applications/Editor-md.app",
      "/Applications/Shared.app",
    ]);
  });

  it("refreshes a stale app icon once no matter how many types offer it", async () => {
    const first = await importModule();
    await first.getFileOpenCandidates("/tasks/a/notes.md");
    await first.getFileOpenCandidates("/tasks/a/data.json");
    await flushSave();

    vi.setSystemTime(NOW + 8 * DAY_MS);
    macCalls.length = 0;
    const second = await importModule();

    // Both types offer Shared.app, whose icon is now stale. One refresh of it
    // should be in flight, not one per requesting file type.
    await Promise.all([
      second.getFileOpenCandidates("/tasks/a/notes.md"),
      second.getFileOpenCandidates("/tasks/a/data.json"),
    ]);
    await waitForBackgroundWork();

    const refreshed = callsOfKind("icon").map(({ arg }) => arg);
    expect(refreshed.filter((appPath) => appPath.includes("Shared"))).toEqual([
      "/Applications/Shared.app",
    ]);
  });
});

describe("Mac app icons", () => {
  it("renders a kept icon again once its app is updated or removed", async () => {
    const appPath = path.join(userDataDir, "Notes.app");
    const plist = path.join(appPath, "Contents", "Info.plist");
    await fs.mkdir(path.dirname(plist), { recursive: true });
    await fs.writeFile(plist, "<plist/>");
    await fs.utimes(plist, new Date(NOW - DAY_MS), new Date(NOW - DAY_MS));
    let installedAt: string | undefined = appPath;
    let drawn = "v1";
    macAnswers.bundle = () => Promise.resolve(installedAt);
    macAnswers.icon = () => Promise.resolve(Buffer.from(drawn));
    // A launch that renders the icon keeps it on disk for the next.
    const launch = async ({ renders = true } = {}) => {
      const { getMacAppIconUrl } = await importModule();
      const icon = await getMacAppIconUrl("com.example.notes");
      if (renders) {
        await flushSave();
      }
      return icon;
    };

    expect(await launch()).toBe("icon://v1");
    expect(callsOfKind("bundle")).toHaveLength(1);
    // Unchanged: kept, with nothing asked of Launch Services.
    expect(await launch({ renders: false })).toBe("icon://v1");
    expect(callsOfKind("bundle")).toHaveLength(1);

    // Updated, which rewrites its Info.plist.
    await fs.utimes(plist, new Date(NOW), new Date(NOW));
    drawn = "v2";
    expect(await launch()).toBe("icon://v2");
    expect(callsOfKind("bundle")).toHaveLength(2);

    await fs.rm(appPath, { recursive: true });
    installedAt = undefined;
    expect(await launch()).toBeNull();
    expect(callsOfKind("bundle")).toHaveLength(3);
  });

  it("renders icons again once macOS restyles them, running or at the next launch", async () => {
    const appPath = path.join(userDataDir, "Notes.app");
    await fs.mkdir(appPath);
    macAnswers.bundle = () => Promise.resolve(appPath);
    macAnswers.icon = () =>
      Promise.resolve(Buffer.from(iconTheme || "default"));
    const ask = async (module: Awaited<ReturnType<typeof importModule>>) => [
      await module.getMacAppIconUrl("com.example.notes"),
      (await module.getFileOpenTarget("/tasks/a/notes.md")).iconUrl,
      (await module.getFileOpenCandidates("/tasks/a/notes.md"))[0]?.iconUrl,
    ];
    const all = (icon: string) => [icon, icon, icon];

    const first = await importModule();
    expect(await ask(first)).toEqual(all("icon://default"));
    expect(await first.dropRestyledIcons()).toBe(false);

    iconTheme = "RegularDark";
    expect(await first.dropRestyledIcons()).toBe(true);
    expect(await ask(first)).toEqual(all("icon://RegularDark"));
    await flushSave();

    // Restyled while the app was closed.
    iconTheme = "ClearDark";
    expect(await ask(await importModule())).toEqual(all("icon://ClearDark"));
  });

  it("renders an icon kept with no app recorded once, then keeps it", async () => {
    const appPath = path.join(userDataDir, "Notes.app");
    await fs.mkdir(appPath);
    await writeCache({
      icons: {
        "bundle-id:com.example.notes": { resolvedAt: NOW, value: "icon://old" },
      },
      version: CACHE_VERSION,
    });
    macAnswers.bundle = () => Promise.resolve(appPath);
    macAnswers.icon = () => Promise.resolve(Buffer.from("new"));

    const first = await importModule();
    expect(await first.getMacAppIconUrl("com.example.notes")).toBe(
      "icon://new",
    );
    await flushSave();
    const second = await importModule();
    expect(await second.getMacAppIconUrl("com.example.notes")).toBe(
      "icon://new",
    );
    expect(callsOfKind("bundle")).toHaveLength(1);
  });

  it("serves the kept icon when its changed app cannot be rendered", async () => {
    const appPath = path.join(userDataDir, "Notes.app");
    await fs.mkdir(appPath);
    await writeCache({
      icons: {
        "bundle-id:com.example.notes": {
          resolvedAt: NOW,
          source: { appPath, changedAt: 1 },
          value: "icon://old",
        },
      },
      version: CACHE_VERSION,
    });
    macAnswers = FAILING_MAC_ANSWERS;

    const { getMacAppIconUrl } = await importModule();
    expect(await getMacAppIconUrl("com.example.notes")).toBe("icon://old");
  });
});

describe("installed Mac apps", () => {
  it("names the identifiers Launch Services finds an app for, outside the Trash", async () => {
    const places: Record<string, string> = {
      "com.example.installed": "/Applications/Installed.app",
      "com.example.trashed": "/Users/me/.Trash/Trashed.app",
    };
    macAnswers.bundle = (bundleId) => Promise.resolve(places[bundleId]);
    const { findInstalledMacApps } = await importModule();

    expect(
      await findInstalledMacApps([
        "com.example.installed",
        "com.example.trashed",
        "com.example.missing",
      ]),
    ).toEqual(new Set(["com.example.installed"]));
  });

  it("names those opened since a time, leaving out one with no date", async () => {
    macAnswers.bundle = (bundleId) =>
      Promise.resolve(`/Applications/${bundleId}.app`);
    Object.assign(lastOpened, {
      "com.example.daily": 200,
      "com.example.old": 99,
    });
    const { macAppsOpenedSince } = await importModule();

    expect(
      await macAppsOpenedSince(
        ["com.example.daily", "com.example.old", "com.example.undated"],
        100,
      ),
    ).toEqual(new Set(["com.example.daily"]));
  });
});

describe("warmCommonFileOpenTargets", () => {
  it("does nothing off macOS", async () => {
    setPlatform("linux");
    const { warmCommonFileOpenTargets } = await importModule();

    await warmCommonFileOpenTargets();

    expect(macCalls).toHaveLength(0);
    expect(execCalls).toHaveLength(0);
  });

  it("warms only the file types missing from the cache", async () => {
    const first = await importModule();
    await first.warmCommonFileOpenTargets();
    await flushSave();
    expect(callsOfKind("candidates").length).toBeGreaterThan(0);

    macCalls.length = 0;
    const second = await importModule();
    await second.warmCommonFileOpenTargets();

    expect(macCalls).toHaveLength(0);
  });

  it("never throws when a lookup fails", async () => {
    macAnswers = FAILING_MAC_ANSWERS;
    const { warmCommonFileOpenTargets } = await importModule();

    await expect(warmCommonFileOpenTargets()).resolves.toBeUndefined();
  });
});

describe("linux", () => {
  let dataDir: string;

  beforeEach(async () => {
    setPlatform("linux");
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "file-open-xdg-"));
    await fs.mkdir(path.join(dataDir, "applications"), { recursive: true });
    vi.stubEnv("XDG_DATA_DIRS", dataDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(dataDir, { force: true, recursive: true });
  });

  it("resolves the default app from the desktop entry", async () => {
    await fs.writeFile(
      path.join(dataDir, "applications", "org.example.Viewer.desktop"),
      "[Desktop Entry]\nName=Example Viewer\nExec=viewer %f\n",
      "utf8",
    );
    execImpl = (call) =>
      Promise.resolve(
        call.args[1] === "filetype"
          ? "text/markdown"
          : "org.example.Viewer.desktop",
      );
    const { getFileOpenTarget } = await importModule();

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toMatchInlineSnapshot(`
      {
        "appName": "Example Viewer",
        "iconUrl": null,
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("draws the app with its hicolor icon", async () => {
    await fs.writeFile(
      path.join(dataDir, "applications", "org.example.Viewer.desktop"),
      "[Desktop Entry]\nName=Example Viewer\nIcon=org.example.Viewer\n",
      "utf8",
    );
    const iconDir = path.join(dataDir, "icons/hicolor/128x128/apps");
    await fs.mkdir(iconDir, { recursive: true });
    await fs.writeFile(path.join(iconDir, "org.example.Viewer.png"), "png");
    execImpl = (call) =>
      Promise.resolve(
        call.args[1] === "filetype"
          ? "text/markdown"
          : "org.example.Viewer.desktop",
      );
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/notes.md");

    expect(target.iconUrl).toBe("icon://png");
  });

  it("draws an app that ships only a scalable SVG icon", async () => {
    await fs.writeFile(
      path.join(dataDir, "applications", "org.example.Svg.desktop"),
      "[Desktop Entry]\nName=Example Svg\nIcon=org.example.Svg\n",
      "utf8",
    );
    const iconDir = path.join(dataDir, "icons/hicolor/scalable/apps");
    await fs.mkdir(iconDir, { recursive: true });
    await fs.writeFile(path.join(iconDir, "org.example.Svg.svg"), "<svg/>");
    execImpl = (call) =>
      Promise.resolve(
        call.args[1] === "filetype"
          ? "application/pdf"
          : "org.example.Svg.desktop",
      );
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/report.pdf");

    expect(target.iconUrl).toBe("svg://<svg/>");
  });

  it("resolves the default browser from xdg-settings", async () => {
    await fs.writeFile(
      path.join(dataDir, "applications", "firefox.desktop"),
      [
        "[Desktop Entry]",
        "Name=Firefox",
        "Icon=firefox",
        "",
        "[Desktop Action new-window]",
        "Name=New Window",
        "",
      ].join("\n"),
      "utf8",
    );
    await fs.mkdir(path.join(dataDir, "pixmaps"), { recursive: true });
    await fs.writeFile(path.join(dataDir, "pixmaps", "firefox.png"), "fx");
    execImpl = (call) =>
      Promise.resolve(
        call.file === "xdg-settings" &&
          call.args.join(" ") === "get default-web-browser"
          ? "firefox.desktop\n"
          : "",
      );
    const { getBrowserOpenTarget } = await importModule();

    expect(await getBrowserOpenTarget()).toMatchInlineSnapshot(`
      {
        "appName": "Firefox",
        "iconUrl": "icon://fx",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("names no browser when xdg-settings has none", async () => {
    execImpl = () => Promise.reject(new Error("xdg-settings: not found"));
    const { getBrowserOpenTarget } = await importModule();

    const target = await getBrowserOpenTarget();

    expect(target.appName).toBeNull();
  });

  it("falls back when the desktop entry is missing", async () => {
    execImpl = (call) =>
      Promise.resolve(
        call.args[1] === "filetype" ? "text/markdown" : "ghost.desktop",
      );
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/notes.md");

    expect(target.appName).toBeNull();
  });
});

describe("win32", () => {
  beforeEach(() => {
    setPlatform("win32");
  });

  it("resolves the default app and its executable icon", async () => {
    execImpl = () =>
      Promise.resolve(
        JSON.stringify({ appName: "Example Editor", exePath: "C:\\ex.exe" }),
      );
    fileIconImpl = () => Promise.resolve({ name: "exe-icon" });
    const { getFileOpenTarget } = await importModule();

    expect(await getFileOpenTarget("/tasks/a/notes.md")).toMatchInlineSnapshot(`
      {
        "appName": "Example Editor",
        "iconUrl": "native://exe-icon",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
  });

  it("resolves the default browser from the https URL association", async () => {
    execImpl = () =>
      Promise.resolve(
        JSON.stringify({
          appName: "Google Chrome",
          exePath: "C:\\chrome.exe",
        }),
      );
    fileIconImpl = () => Promise.resolve({ name: "chrome-icon" });
    const { getBrowserOpenTarget } = await importModule();

    expect(await getBrowserOpenTarget()).toMatchInlineSnapshot(`
      {
        "appName": "Google Chrome",
        "iconUrl": "native://chrome-icon",
        "launchAppPath": null,
        "opensUnnamed": false,
      }
    `);
    expect(execCalls[0]?.script).toContain(
      "AssocQueryString(0, $what, 'https'",
    );
  });

  it("caps how many lookups run at once", async () => {
    const { getFileOpenTarget } = await importModule();
    const release: (() => void)[] = [];
    execImpl = () =>
      new Promise((resolve) => {
        release.push(() => {
          resolve(
            JSON.stringify({
              appName: "Example Editor",
              exePath: "C:\\ex.exe",
            }),
          );
        });
      });

    const extensions = ["md", "json", "csv", "txt", "png", "pdf"];
    const lookups = extensions.map((ext) =>
      getFileOpenTarget(`/tasks/a/file.${ext}`),
    );
    let settled = false;
    void Promise.allSettled(lookups).then(() => {
      settled = true;
    });
    // Drain in waves: each release lets a queued lookup take the freed slot.
    // Draining until the work settles rather than for a fixed number of waves
    // matters because the first lookup sits behind the disk cache read, which
    // is real I/O: a fixed count can run out before a single exec is queued,
    // leaving nobody to release it.
    while (!settled) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const resolve of release.splice(0)) {
        resolve();
      }
    }
    await Promise.all(lookups);

    expect(execCalls).toHaveLength(extensions.length);
    expect(peakConcurrentExecs).toBe(2);
  });

  it("refuses to interpolate an extension that isn't a simple one", async () => {
    fileIconImpl = () => Promise.resolve({ name: "file-type" });
    const { getFileOpenTarget } = await importModule();

    const target = await getFileOpenTarget("/tasks/a/notes.'; rm -rf /;'");

    expect(target.appName).toBeNull();
    expect(execCalls).toHaveLength(0);
  });
});
