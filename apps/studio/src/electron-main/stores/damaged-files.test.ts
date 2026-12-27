// land: every landing. It reads source as text to find the modules that make a
// store, which `vitest related` cannot trace to a store just added.
// turn end: apps/studio/src/electron-main/** with defineStore
import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import type { Cookie, Session } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SHARED_KEPT_FILES, WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every file the app keeps, opened as a launch finds it and then saved to:
 * whatever a damaged one had is still on disk afterward, and the app starts.
 *
 * A store joins by itself: every module that makes one with `defineStore` is
 * loaded, and each store there is then opened from `storeOpeners`.
 */

const dir = vi.hoisted(() => ({ path: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => dir.path, isPackaged: false, on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  default: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  screen: {},
}));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: true } }));
vi.mock("@/electron-main/lib/electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return {
    createScopedLogger: () => log,
    logger: { ...log, scope: () => log },
  };
});
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => path.join(dir.path, "workspace"),
  workspaceBrowserDir: () => path.join(dir.path, "machine", "browser"),
  workspaceKeysDir: () => path.join(dir.path, "machine", "keys"),
  workspaceMachineDir: () => path.join(dir.path, "machine"),
  workspaceWindowDir: () => path.join(dir.path, "machine", "window"),
}));
// What the account stores' modules reach that needs a running app.
vi.mock("@/electron-main/lib/notices", () => ({ noteSignedOut: vi.fn() }));
vi.mock("@/electron-main/windows/foreground", () => ({
  focusAppWindow: vi.fn(),
}));
// electron-store finds the userData folder itself, inside Electron alone.
vi.mock("@/electron-main/stores/store", async (original) => {
  const stores = await original<typeof import("./store")>();
  return {
    ...stores,
    defineStore: (
      options: Parameters<typeof stores.defineStore>[0],
      opened: Parameters<typeof stores.defineStore>[1],
    ) => stores.defineStore(() => ({ cwd: dir.path, ...options() }), opened),
  };
});

const { flushStoreWrites, rememberStoreReads, storeOpeners } =
  await import("./store");
const { createKeptStateStore } = await import("./workspace/kept-state");
const { createKeptSessionStorage } =
  await import("@/electron-main/browser-view/tab-session-storage");
const { createSavedHistories } =
  await import("@/electron-main/browser-view/saved-histories");
const { createNewTabDrafts } =
  await import("@/electron-main/drafts/new-tab-drafts");
const { resolveWorkspace, workspaceLayoutMarks } =
  await import("@/electron-main/lib/workspaces");

const made: string[] = [];
const freshFolder = () => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), "damaged-files-"));
  made.push(dir.path);
};
afterAll(() => {
  for (const folder of made) {
    fs.rmSync(folder, { force: true, recursive: true });
  }
});

/** Fetched again when lost, so a damaged one is written over with no copy kept. */
const CACHES = [
  "image-model-cache.json",
  "model-cache.json",
  "video-model-cache.json",
];

type Save = () => Promise<void> | void;

/** A file the app keeps, and what a launch does with it. */
interface KeptFile {
  /** Where it is, from the test's folder. */
  file: string;
  /** Reads the file as a launch does, and answers what saves to it. */
  launch: () => Promise<Save> | Save;
}

const modules = Object.entries(
  import.meta.glob<unknown>(["../**/*.ts", "!../**/*.test.ts"]),
).map(([name, load]) => ({
  load,
  name: path.basename(name, ".ts"),
  source: fs.readFileSync(path.join(import.meta.dirname, name), "utf8"),
}));
for (const { load, name, source } of modules) {
  if (!/\bdefineStore[(<]/.test(source) || name === "store") {
    continue;
  }
  await load();
  if (!/^(export )?const \w+ = defineStore/m.test(source)) {
    // One that makes stores of a kind, for the modules that import it to name.
    for (const importer of modules) {
      if (importer.source.includes(`/${name}"`)) {
        await importer.load();
      }
    }
  }
}

freshFolder();
const stores = storeOpeners.map(
  (open): KeptFile => ({
    file: path.relative(dir.path, open().path),
    launch: () => {
      const store = open();
      return () => {
        store.store = { ...store.store };
        flushStoreWrites();
      };
    },
  }),
);

const keptFiles: KeptFile[] = [
  ...([...SHARED_KEPT_FILES, WINDOW_KEPT_FILE] as const).map((name) => ({
    file: `${name}.json`,
    launch: () => {
      const kept = createKeptStateStore(() => dir.path, { keptFiles: [name] });
      kept.snapshot();
      return () => {
        kept.set(name, "a-key.v1", "a value");
        kept.flush();
      };
    },
  })),
  {
    file: "tab-histories.json",
    launch: () => {
      const saved = createSavedHistories({
        fileOf: () => path.join(dir.path, "tab-histories.json"),
        keepsHistory: () => true,
      });
      saved.read();
      return () => {
        saved.writeNow([]);
      };
    },
  },
  {
    file: "tab-session-storage.json",
    launch: () => {
      const saved = createKeptSessionStorage(() =>
        path.join(dir.path, "tab-session-storage.json"),
      );
      saved.readSaved();
      return async () => {
        const tab = browserTargetOf(StoreId.newTabId());
        saved.keep(tab, [
          { items: [["cart", "2"]], origin: "https://shop.example" },
        ]);
        await saved.writeNow([tab]);
      };
    },
  },
  {
    file: "session-cookies.json",
    launch: async () => {
      vi.resetModules();
      const cookies =
        await import("@/electron-main/browser-view/session-cookies");
      let change = (_: unknown, _cookie: Cookie) => {};
      const session = {
        cookies: {
          get: () => Promise.resolve([]),
          on: (_: string, listener: typeof change) => {
            change = listener;
          },
          set: () => Promise.resolve(),
        },
      };
      await cookies.keepSessionCookies(
        // The three calls this makes of a browser session.
        session as unknown as Session,
        dir.path,
      );
      return async () => {
        change(undefined, {
          domain: "shop.example",
          name: "sid",
          sameSite: "lax",
          session: true,
          value: "abc",
        });
        await cookies.writeSessionCookies();
      };
    },
  },
  {
    file: "new-tab-drafts.json",
    launch: () => {
      const drafts = createNewTabDrafts({ windowDir: dir.path });
      return () => {
        const draft = { createdAt: 1, id: "a-draft", updatedAt: 1, words: "a" };
        drafts.applied(
          { client: "a", ops: [{ draft, type: "create" }], seq: 1 },
          [draft],
        );
      };
    },
  },
  {
    file: "workspaces.json",
    launch: () => {
      const open = () => {
        resolveWorkspace({ pin: undefined, userDataDir: dir.path });
      };
      open();
      return open;
    },
  },
  {
    file: path.join(".instrument", "workspace.json"),
    launch: () => {
      const marks = workspaceLayoutMarks(dir.path);
      marks.read();
      return () => {
        try {
          marks.write({});
        } catch {
          // Refused: a launch says the folder can't be opened.
        }
      };
    },
  },
];

/** Everything on disk in the test's folder. */
const contentsKept = () =>
  fs
    .readdirSync(dir.path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"),
    );

beforeEach(() => {
  freshFolder();
  rememberStoreReads(() => true);
});

it("finds the stores the app has, the caches among them", () => {
  expect(stores.map(({ file }) => file)).toEqual(
    expect.arrayContaining([...CACHES, "machine-preferences.json"]),
  );
});

describe.each([...stores, ...keptFiles])("$file", ({ file, launch }) => {
  /** The file as the app last saved it, found by saving one. */
  const savedText = async () => {
    const save = await launch();
    await save();
    return fs.readFileSync(path.join(dir.path, file), "utf8");
  };

  it("starts and saves with none there", async () => {
    expect(JSON.parse(await savedText())).toBeTypeOf("object");
  });

  it.each([
    { damage: () => "", what: "empty" },
    {
      damage: (text: string) => text.slice(0, Math.ceil(text.length / 2)),
      what: "cut short",
    },
    // A store's schema refuses it, though it is whole JSON.
    ...(stores.some((store) => store.file === file)
      ? [{ damage: (text: string) => `[${text}]`, what: "of another shape" }]
      : []),
  ])("keeps what is left of one that is $what", async ({ damage }) => {
    const left = damage(await savedText());
    fs.writeFileSync(path.join(dir.path, file), left);

    const save = await launch();
    await save();

    const isKept = left !== "" && !CACHES.includes(file);
    expect(contentsKept()).toEqual(
      expect.arrayContaining(isKept ? [left] : []),
    );
    expect(
      JSON.parse(fs.readFileSync(path.join(dir.path, file), "utf8")),
    ).toBeTypeOf("object");
  });

  // A folder in its place is refused on every system, whoever runs the test.
  it("starts with one it can't read, and leaves it as it is", async () => {
    const inIt = path.join(dir.path, file, "kept");
    fs.mkdirSync(path.dirname(inIt), { recursive: true });
    fs.writeFileSync(inIt, "what was there");

    const save = await launch();
    await save();

    expect(fs.readFileSync(inIt, "utf8")).toBe("what was there");
  });
});
