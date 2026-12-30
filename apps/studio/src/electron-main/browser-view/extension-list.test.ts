import { type DeviceId, newDeviceId } from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { type Session } from "electron";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { publisher } from "@/electron-main/rpc/publisher";

import {
  addBrowserExtension,
  answerExtensionInstall,
  enableBrowserExtensions,
  listExtensionsElsewhere,
  openExtensionList,
  removeBrowserExtension,
} from "./extensions";
import { fetchStorePackages } from "./extension-store-updates";

const HERE = newDeviceId();
const THERE = newDeviceId();
const CLIPPER = "a".repeat(32);
const NOTES = "b".repeat(32);
const DRAFT = "c".repeat(32);

/** Set before the modules under test read them. */
const state = vi.hoisted(() => ({
  devicesDir: "",
  keptDevice: "",
  packages: new Map<string, { archive: Buffer; key: Buffer }>(),
  records: new Map<string, object>(),
}));

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  return {
    app: new Emitter(),
    BaseWindow: class {},
    BrowserWindow: {},
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    Menu: { getApplicationMenu: () => null },
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
    nativeTheme: new Emitter(),
    session: {},
    webContents: { getAllWebContents: () => [] },
    WebContentsView: class {
      webContents = {
        close: () => {},
        executeJavaScript: () => Promise.resolve(true),
        loadURL: () => Promise.resolve(),
      };
    },
  };
});
vi.mock("electron-chrome-extensions", () => ({
  ElectronChromeExtensions: class {
    handleApiCall() {}
  },
  setSessionPartitionResolver: () => {},
}));
vi.mock("electron-chrome-web-store", () => ({
  installChromeWebStore: () => Promise.resolve(),
}));
vi.mock("@/electron-main/stores/workspace/browser-extensions", () => ({
  extensionRecord: (id: string) => state.records.get(id),
  forgetExtensionRecord: (id: string) => state.records.delete(id),
  updateExtensionRecord: (id: string, change: object) => {
    state.records.set(id, { ...state.records.get(id), ...change });
  },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => [] }),
}));
vi.mock("@/electron-main/windows/steps-window", () => ({}));
vi.mock("@/electron-main/windows/window-command", () => ({}));
vi.mock("@/electron-main/lib/actions", () => ({
  recordPersonAction: vi.fn(),
}));
vi.mock("@/electron-main/lib/launch-device-id", () => ({
  machineStateDevice: () => ({
    read: () => ({ deviceId: state.keptDevice }),
  }),
}));
vi.mock("@/electron-main/lib/main-place", () => ({
  mainStoreFolders: () => ({ devicesDir: state.devicesDir }),
}));
vi.mock("./extension-bookmark-calls", () => ({ answerBookmarkCalls: vi.fn() }));
vi.mock("./extension-download-calls", () => ({ answerDownloadCalls: vi.fn() }));
vi.mock("./extension-history-calls", () => ({ answerHistoryCalls: vi.fn() }));
vi.mock("./extension-identity", () => ({ answerIdentityCalls: vi.fn() }));
vi.mock("./extension-side-panels", () => ({ answerSidePanelCalls: vi.fn() }));
vi.mock("./extension-open-tabs", () => ({
  reloadOpenTabsFor: () => Promise.resolve(),
}));
vi.mock("./extension-store-updates", async (importOriginal) => ({
  ...(await importOriginal()),
  downloadStorePackage: ({ id }: { id: string }) =>
    Promise.resolve(state.packages.get(id)),
  fetchStorePackages: vi.fn((ids: string[]) =>
    Promise.resolve(
      ids.flatMap((id) =>
        state.packages.has(id)
          ? [{ id, sha256: "", url: "", version: "1.0" }]
          : [],
      ),
    ),
  ),
}));
vi.mock("./log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn(), subscribe: vi.fn() },
}));

const manifestOf = (name: string) => ({
  key: "AAAA",
  manifest_version: 3,
  name,
  permissions: ["history"],
  update_url: "https://clients2.google.com/service/update2/crx",
  version: "1.0",
});

const root = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "extension-list-")),
);
const extensionsDir = path.join(root, "extensions");
state.devicesDir = path.join(root, "devices");
state.keptDevice = HERE;
const opened: SyncedStore[] = [];

afterAll(() => {
  for (const store of opened) {
    store.close();
  }
  fs.rmSync(root, { force: true, recursive: true });
});

/** Puts an extension's folder where an earlier launch left it. */
function installedBefore(id: string, manifest: object) {
  const dir = path.join(extensionsDir, id, "1.0_0");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
}

/** The list as another computer reads it from the files, by extension id. */
async function listedBy(device: DeviceId) {
  const store = await openSyncedStore({
    device: newDeviceId(),
    devicesDir: state.devicesDir,
    domain: "extensions",
    watch: false,
  });
  opened.push(store);
  const prefix = `installed/${device}/`;
  return Object.fromEntries(
    [...store.entries(prefix)].map(([key, value]) => [
      key.slice(prefix.length),
      value,
    ]),
  );
}

describe("the list of the computers' extensions", () => {
  it("has what was installed before it, and follows each one added and removed", async () => {
    const running = new Set<string>();
    const guestSession = {
      clearStorageData: () => Promise.resolve(),
      extensions: Object.assign(new EventEmitter(), {
        getAllExtensions: () => [...running].map((id) => ({ id })),
        getExtension: (id: string) => (running.has(id) ? { id } : null),
        loadExtension: (dir: string) => {
          running.add(path.basename(path.dirname(dir)));
          return Promise.resolve();
        },
        removeExtension: (id: string) => running.delete(id),
      }),
      serviceWorkers: new EventEmitter(),
    };
    installedBefore(NOTES, manifestOf("Notes"));
    // Made on this computer, so no other can add it.
    installedBefore(DRAFT, { ...manifestOf("Draft"), update_url: undefined });
    const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    await zip.add(
      "manifest.json",
      new TextReader(JSON.stringify(manifestOf("Clipper"))),
    );
    state.packages.set(CLIPPER, {
      archive: Buffer.from(await zip.close()),
      key: Buffer.from("key"),
    });
    const there = await openSyncedStore({
      device: THERE,
      devicesDir: state.devicesDir,
      domain: "extensions",
      watch: false,
    });
    opened.push(there);
    const clipper = { from: "chrome-web-store", icon: null, name: "Clipper" };
    await there.apply([
      { key: `installed/${THERE}/${CLIPPER}`, t: "set", value: clipper },
    ]);

    // A launch writing as a device of its own keeps no list.
    enableBrowserExtensions(guestSession as unknown as Session, extensionsDir);
    await openExtensionList(newDeviceId());
    expect(await listExtensionsElsewhere()).toEqual([]);

    await openExtensionList(HERE);
    const notes = { from: "chrome-web-store", icon: null, name: "Notes" };
    expect(await listedBy(HERE)).toEqual({ [NOTES]: notes });
    expect(await listExtensionsElsewhere()).toEqual([
      { icon: null, id: CLIPPER, name: "Clipper" },
    ]);

    // Nothing is added on a no.
    const answerWith = (allow: boolean) =>
      vi.mocked(publisher.publish).mockImplementation((event, sent) => {
        if (event === "browser.extension-install-asked") {
          const { askId, lines, name } = sent as {
            askId: string;
            lines: string[];
            name: string;
          };
          expect({ lines, name }).toEqual({
            lines: ["Read and change your browsing history"],
            name: "Clipper",
          });
          answerExtensionInstall(askId, allow);
        }
      });
    answerWith(false);
    await addBrowserExtension(CLIPPER);
    expect(await listedBy(HERE)).toEqual({ [NOTES]: notes });
    expect(running.has(CLIPPER)).toBe(false);

    answerWith(true);
    await addBrowserExtension(CLIPPER);
    expect(running.has(CLIPPER)).toBe(true);
    expect(await listedBy(HERE)).toEqual({
      [CLIPPER]: clipper,
      [NOTES]: notes,
    });
    expect(await listExtensionsElsewhere()).toEqual([]);

    await removeBrowserExtension(CLIPPER);
    expect(await listedBy(HERE)).toEqual({ [NOTES]: notes });
    expect(await listedBy(THERE)).toEqual({ [CLIPPER]: clipper });
    expect(await listExtensionsElsewhere()).toEqual([]);

    await expect(addBrowserExtension(DRAFT)).rejects.toThrow("no package");
    expect(fetchStorePackages).toHaveBeenLastCalledWith([DRAFT]);
  });
});
