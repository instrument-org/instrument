import fs, { type Stats } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type AbsolutePath } from "../../../schemas/paths";
import { type WorkspaceConfig } from "../../../types";
import { type CloudService } from "../../cloud-service";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { mainClientOver, mainLinkOver, serveMain, servicesFromMain } from ".";
import { datalessCheck } from "./files";
import { type FromMain } from "./from-main";
import { type MainState } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

const channels: MessageChannel[] = [];
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-files-"));
});
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
  fs.rmSync(dir, { force: true, recursive: true });
});

/**
 * The services the host builds from main's `config`, served over a
 * node MessageChannel, with the host's copy of main's state.
 */
function hostServicesOf(
  config: WorkspaceConfig,
  start: Partial<FromMain["start"]> = {},
) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(config)),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(config));
  const host = servicesFromMain({
    main: mainClientOver(mainLinkOver(client, () => undefined)),
    modelCaches: NOOP_MODEL_CACHES,
    start: {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
      ...start,
    },
    state,
  });
  return { host, state };
}

/** Main's config, as much of it as these tests reach. */
function mainConfig(files: Partial<WorkspaceConfig>) {
  // Only what main's state is read from, the file functions and
  // `captureException` are reached.
  return {
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    captureException: () => undefined,
    trashItem: () => Promise.resolve(),
    ...files,
  } satisfies Partial<WorkspaceConfig> as WorkspaceConfig;
}

function made(...parts: string[]): string {
  const folder = path.join(...parts);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

describe("the cloud checks the host answers itself", () => {
  it.each<{
    expected: Partial<Record<NodeJS.Platform, CloudService>>;
    file: (folders: { home: string; link: string; oneDrive: string }) => string;
    where: string;
  }>([
    {
      expected: { darwin: "icloud-drive" },
      file: ({ home }) =>
        path.join(home, "Library", "Mobile Documents", "Notes", "list.md"),
      where: "in iCloud Drive",
    },
    {
      expected: { darwin: "icloud-drive" },
      file: ({ link }) => path.join(link, "list.md"),
      where: "through a link into iCloud Drive",
    },
    {
      expected: { darwin: "icloud-drive" },
      file: ({ home }) => path.join(home, "Documents", "list.md"),
      where: "in Documents, which iCloud syncs",
    },
    {
      expected: {},
      file: ({ home }) => path.join(home, "Desktop", "list.md"),
      where: "on the Desktop, which iCloud does not sync",
    },
    {
      expected: { win32: "onedrive" },
      file: ({ oneDrive }) => path.join(oneDrive, "Notes", "list.md"),
      where: "in OneDrive",
    },
    {
      expected: {},
      file: () => path.join(dir, "plain", "list.md"),
      where: "in a plain folder",
    },
  ])(
    "answers a file $where as main's cloud folders say",
    ({ expected, file }) => {
      const home = made(dir, "home");
      const iCloud = made(home, "Library", "Mobile Documents", "Notes");
      const oneDrive = made(dir, "OneDrive - Acme");
      const link = path.join(dir, "elsewhere");
      // A junction on Windows, which needs no privilege; a link elsewhere.
      fs.symlinkSync(iCloud, link, "junction");
      const { host, state } = hostServicesOf(
        mainConfig({ cloudServiceOf: () => undefined }),
      );
      // Main sends its folders with their links resolved, and the file's own
      // spelling (a temporary folder's link on macOS, a short name on
      // Windows) is resolved in the host.
      state.update({
        files: {
          ...state.current().files,
          cloud: {
            home: fs.realpathSync.native(home),
            oneDriveDirs: [fs.realpathSync.native(oneDrive)],
            platform:
              process.platform === "darwin" || process.platform === "win32"
                ? process.platform
                : "linux",
            syncsToICloud: { Desktop: false, Documents: true },
          },
        },
      });

      expect(host.files.cloudServiceOf?.(file({ home, link, oneDrive }))).toBe(
        expected[process.platform],
      );
    },
  );

  it("leaves out the cloud checks main has none of", () => {
    const { host } = hostServicesOf(mainConfig({}));

    expect(host.files.cloudServiceOf).toBeUndefined();
    expect(host.files.isDataless).toBeUndefined();
  });
});

describe("whether a file is kept by name only, in the host", () => {
  const fileWith = (blocks: number) =>
    ({
      blocks,
      isFile: () => true,
      size: 2048,
    }) satisfies Partial<Stats> as Stats;
  // A file with contents and no blocks on disk: the only kind macOS can
  // keep by name only.
  const noBlocks = fileWith(0);
  const onDisk = fileWith(8);
  const onMac = process.platform === "darwin";

  it("asks the Mac's module where it loads, for a file with no blocks only", () => {
    const module = path.join(dir, "instrument-mac.cjs");
    fs.writeFileSync(
      module,
      'module.exports = { isDataless: (file) => file.endsWith("kept.md") };',
    );
    const isDataless = datalessCheck(module);

    expect(isDataless(path.join(dir, "kept.md"), noBlocks)).toBe(onMac);
    expect(isDataless(path.join(dir, "here.md"), noBlocks)).toBe(false);
    expect(isDataless(path.join(dir, "kept.md"), onDisk)).toBe(false);
  });

  it("tells by the block count alone where the module fails to load", () => {
    const isDataless = datalessCheck(path.join(dir, "missing.node"));

    expect(isDataless(path.join(dir, "here.md"), noBlocks)).toBe(onMac);
    expect(isDataless(path.join(dir, "here.md"), onDisk)).toBe(false);
  });

  it("answers no for every file where main has no module", () => {
    expect(datalessCheck(undefined)(path.join(dir, "kept.md"), noBlocks)).toBe(
      false,
    );
  });
});

describe("whether a file is refused, in the host", () => {
  it("answers by the rule main started it with, asking main nothing", async () => {
    const keys = made(dir, "app data", "keys");
    const shown = made(dir, "app data", "workspaces", "Home");
    const asked: string[] = [];
    const { host } = hostServicesOf(
      mainConfig({
        isRefusedFile: (hostPath) => {
          asked.push(hostPath);
          return Promise.resolve(false);
        },
      }),
      {
        viewRule: {
          chatCopies: [],
          refused: [path.join(dir, "app data")],
          viewable: [path.join(dir, "app data", "workspaces")],
          work: [],
        },
      },
    );

    expect(await host.files.isRefusedFile?.(path.join(keys, "key.json"))).toBe(
      true,
    );
    expect(await host.files.isRefusedFile?.(path.join(shown, "notes.md"))).toBe(
      false,
    );
    expect(asked).toEqual([]);
  });

  it("refuses nothing where main started it with no rule", () => {
    const { host } = hostServicesOf(
      mainConfig({ isRefusedFile: () => Promise.resolve(true) }),
    );

    expect(host.files.isRefusedFile).toBeUndefined();
  });
});

describe("the Finder's answers and download requests, in the host", () => {
  /** Main's config with each of the Finder's functions and the download request, none of which the host should call. */
  function mainAsked(asked: string[]) {
    return mainConfig({
      finderEntries: (folder) => {
        asked.push(folder);
        return Promise.resolve([]);
      },
      macosPromptOnScreen: () => {
        asked.push("prompt on screen");
        return Promise.resolve(false);
      },
      requestDownload: (file) => {
        asked.push(file);
        return Promise.resolve();
      },
      resolveAlias: (at) => {
        asked.push(at);
        return Promise.resolve(undefined);
      },
    });
  }

  it("asks the Mac's module where main loads it from, asking main nothing", async () => {
    const module = path.join(dir, "instrument-mac.cjs");
    fs.writeFileSync(
      module,
      `module.exports = {
        finderEntries: async (folder) =>
          folder.endsWith("unreadable")
            ? JSON.stringify({ error: "No such folder" })
            : JSON.stringify({ entries: [{ name: "Photos Library", package: true }] }),
        promptOnScreen: async () => JSON.stringify({ onScreen: true }),
        resolveAlias: async (at) =>
          JSON.stringify(at.endsWith("alias") ? { path: ${JSON.stringify(dir)} } : { error: "Not an alias" }),
      };`,
    );
    const asked: string[] = [];
    const { host } = hostServicesOf(mainAsked(asked), {
      nativeModulePath: module,
    });

    expect(await host.files.finderEntries?.(dir)).toEqual([
      { name: "Photos Library", package: true },
    ]);
    await expect(
      host.files.finderEntries?.(path.join(dir, "unreadable")),
    ).rejects.toThrow("No such folder");
    expect(await host.files.resolveAlias?.(path.join(dir, "alias"))).toBe(dir);
    expect(await host.files.resolveAlias?.(path.join(dir, "notes.md"))).toBe(
      undefined,
    );
    expect(await host.files.macosPromptOnScreen?.()).toBe(true);
    expect(asked).toEqual([]);
  });

  it("answers as main does with no module and no launcher", async () => {
    const asked: string[] = [];
    const { host } = hostServicesOf(mainAsked(asked));

    expect(await host.files.finderEntries?.(dir)).toEqual([]);
    expect(await host.files.macosPromptOnScreen?.()).toBe(false);
    expect(await host.files.resolveAlias?.(path.join(dir, "alias"))).toBe(
      undefined,
    );
    await host.files.requestDownload?.(path.join(dir, "kept.md"));
    expect(asked).toEqual([]);
  });

  // The launcher is a Mac program; a shell script stands in for it.
  it.skipIf(process.platform === "win32")(
    "asks the launcher main starts it with to download a file",
    async () => {
      const said = path.join(dir, "said.txt");
      const launcher = path.join(dir, "launcher");
      fs.writeFileSync(launcher, `#!/bin/sh\necho "$@" > "${said}"\n`);
      fs.chmodSync(launcher, 0o755);
      const asked: string[] = [];
      const { host } = hostServicesOf(mainAsked(asked), {
        downloader: launcher,
      });

      await host.files.requestDownload?.(path.join(dir, "kept.md"));

      expect(fs.readFileSync(said, "utf8").trim()).toBe(
        `download ${path.join(dir, "kept.md")}`,
      );
      expect(asked).toEqual([]);
    },
  );
});

describe("the file and Trash calls the host makes through main", () => {
  it("moves a thing to main's Trash and puts it back, over a port", async () => {
    const trash = made(dir, "Trash");
    const file = path.join(made(dir, "notes"), "list.md");
    fs.writeFileSync(file, "milk");
    const { host } = hostServicesOf(
      mainConfig({
        putBackFromTrash: async (id) => {
          const [from, to] = id.split("\n");
          if (!from || !to || !fs.existsSync(from)) {
            throw new Error("That was already put back.");
          }
          await fs.promises.rename(from, to);
        },
        trashItemUndoably: async (at) => {
          const into = path.join(trash, path.basename(at));
          await fs.promises.rename(at, into);
          return `${into}\n${at}`;
        },
      }),
    );

    const id = await host.trash.trashItemUndoably?.(file as AbsolutePath);
    expect(fs.existsSync(file)).toBe(false);
    await host.trash.putBackFromTrash?.(id ?? "");

    expect(fs.readFileSync(file, "utf8")).toBe("milk");
    await expect(host.trash.putBackFromTrash?.(id ?? "")).rejects.toThrow(
      "That was already put back.",
    );
  });

  it("reaches each file function main has, and leaves out those it has not", async () => {
    const iconed: string[] = [];
    const { host } = hostServicesOf(
      mainConfig({
        ensureOutputFolderIcon: (folder) => {
          iconed.push(folder);
          return Promise.resolve();
        },
      }),
    );

    await host.files.ensureOutputFolderIcon?.(dir);
    expect(iconed).toEqual([dir]);
    expect(host.files.driveNames).toBeUndefined();
    expect(host.files.macAppAccess).toBeUndefined();
    expect(host.trash.putBackFromTrash).toBeUndefined();
    expect(host.trash.trashItemUndoably).toBeUndefined();
  });
});
