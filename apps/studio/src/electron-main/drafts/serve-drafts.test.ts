import {
  DeviceIdSchema,
  newDeviceId,
  whenWorkspaceHasPhone,
} from "@instrument-org/workspace/device";
import { copyEntrySync } from "@instrument-org/workspace/launch";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { DRAFTS_CHANNEL, type DraftOpBatch } from "@/shared/drafts";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { startMainPlace } from "@/tests/main-place";
import { ipcMain, type WebContents } from "electron";

import { openDrafts } from "./serve-drafts";

const workspace = vi.hoisted(() => ({ dir: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => path.join(workspace.dir, "user-data") },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { trashItem: vi.fn() },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.dir,
  workspaceMachineDir: () => path.join(workspace.dir, "machine"),
  workspaceWindowDir: () => path.join(workspace.dir, "window"),
}));
vi.mock("../lib/electron-logger", () => ({
  createScopedLogger: () => ({
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  }),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
// The real look, watched for the folder it is given.
vi.mock("@instrument-org/workspace/device", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@instrument-org/workspace/device")>();
  return {
    ...real,
    whenWorkspaceHasPhone: vi.fn(real.whenWorkspaceHasPhone),
  };
});

const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");

let copier: CopierClient | undefined;

afterEach(() => {
  copier?.stop();
  fs.rmSync(workspace.dir, { force: true, recursive: true });
});

it("finds a phone using the workspace in main's place, with no workspace places installed", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  copier = startMainPlace({ device: HERE, rootDir: workspace.dir });
  const phone = path.join(copier.localDir, newDeviceId());
  fs.mkdirSync(phone, { recursive: true });
  fs.writeFileSync(
    path.join(phone, "device.json"),
    JSON.stringify({ name: "iPhone", platform: "ios" }),
  );

  openDrafts(HERE, { onDiskFull: vi.fn() });

  await vi.waitFor(() => {
    expect(whenWorkspaceHasPhone).toHaveBeenCalled();
  });
  await expect(
    vi.mocked(whenWorkspaceHasPhone).mock.results[0]?.value,
  ).resolves.toBe(true);
});

it("applies a window's change sent while the workspace starts once its drafts are open, in place of refusing it", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  // Fresh modules: the drafts this file opened above are not open here.
  vi.resetModules();
  const drafts = await import("./serve-drafts");
  const run = await import("@/electron-main/lib/workspace-run");
  const place = await import("@/tests/main-place");
  vi.mocked(ipcMain.handle).mockClear();
  drafts.serveDrafts();
  const apply = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.apply)?.[1];
  let started: () => void = () => undefined;
  run.noteStarting(
    new Promise<void>((resolve) => {
      started = resolve;
    }),
  );

  // The window came up before the launch's upgrades were done.
  const applied = apply?.({} as never, {
    client: "window",
    ops: [
      {
        draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan the trip" },
        type: "create",
      },
    ],
    seq: 1,
  });
  copier = place.startMainPlace({ device: HERE, rootDir: workspace.dir });
  drafts.openDrafts(HERE, { onDiskFull: vi.fn() });
  started();
  await applied;

  const seen: string[] = [];
  drafts.watchDrafts((snapshot) => {
    seen.push(...snapshot.drafts.map((draft) => draft.words));
  });
  expect(seen).toEqual(["Plan the trip"]);
});

/** What a window's changes come from, as far as the drafts ask of it. */
function windowContents(id: number) {
  return Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => false,
  }) as unknown as WebContents;
}

/**
 * A launch of main's drafts in fresh modules, as far as its windows' changes:
 * served, and its start under way until `started` settles.
 */
async function launch(started: Promise<void>) {
  vi.resetModules();
  const drafts = await import("./serve-drafts");
  const run = await import("@/electron-main/lib/workspace-run");
  const place = await import("@/tests/main-place");
  vi.mocked(ipcMain.handle).mockClear();
  vi.mocked(ipcMain.on).mockClear();
  drafts.serveDrafts();
  const handler = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.apply)?.[1];
  const loads = vi
    .mocked(ipcMain.on)
    .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.load)?.[1];
  const onClaimsLeft = vi.fn();
  run.noteStarting(started);
  return {
    apply: (batch: DraftOpBatch, sender = windowContents(1)) =>
      handler?.({ sender } as never, batch),
    drafts,
    /** A window's page loads, the one it had before gone with it. */
    loads: (sender: WebContents) => {
      loads?.({ sender } as never);
    },
    onClaimsLeft,
    /** Opens the drafts, with main's place set as the start sets it. */
    open: () => {
      copier = place.startMainPlace({ device: HERE, rootDir: workspace.dir });
      drafts.openDrafts(HERE, { onClaimsLeft, onDiskFull: vi.fn() });
    },
  };
}

/** Every draft's words, once the drafts' first read is over. */
async function wordsOnceRead(
  drafts: typeof import("./serve-drafts"),
): Promise<string[]> {
  return new Promise((resolve) => {
    const stop = drafts.watchDrafts((snapshot) => {
      if (snapshot.loading === undefined) {
        stop();
        resolve(snapshot.drafts.map((draft) => draft.words));
      }
    });
  });
}

it("applies a change sent while the drafts are read after the ones held before they opened", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  const { apply, drafts, open } = await launch(Promise.resolve());
  const held = apply({
    client: "window",
    ops: [
      {
        draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan" },
        type: "create",
      },
    ],
    seq: 1,
  });
  // The upgrades are done and the drafts' first read is under way.
  open();
  const sent = apply({
    client: "window",
    ops: [{ at: 2, id: "a", set: { words: "Plan the trip" }, type: "update" }],
    seq: 2,
  });
  await Promise.all([held, sent]);

  const seen: string[] = [];
  drafts.watchDrafts((snapshot) => {
    seen.push(...snapshot.drafts.map((draft) => draft.words));
  });
  expect(seen).toEqual(["Plan the trip"]);
});

it.each([
  ["closes", (from: WebContents) => from.emit("destroyed")],
  [
    "loads again",
    (from: WebContents, { loads }: Awaited<ReturnType<typeof launch>>) => {
      loads(from);
    },
  ],
])(
  "says which drafts a window was sending as it %s, those whose message is written and another window's left out",
  async (_, leave) => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    const run = await launch(Promise.resolve());
    run.open();
    await wordsOnceRead(run.drafts);
    const [closing, other] = [windowContents(1), windowContents(2)];
    const claim = (id: string, at = 2): DraftOpBatch["ops"] => [
      {
        draft: { createdAt: 1, id, updatedAt: 1, words: id },
        type: "create",
      },
      {
        at,
        chatId: ChatIdSchema.parse("2026-12-20-trip"),
        id,
        type: "claim",
        words: id,
      },
    ];
    await run.apply(
      { client: "window", ops: [...claim("a"), ...claim("written")], seq: 1 },
      closing,
    );
    await run.apply({ client: "other", ops: claim("b"), seq: 1 }, other);
    run.drafts.applyDraftOpsInMain([
      { id: "written", messageId: "m1", type: "sent" },
    ]);
    // Refused, as the other window has it on its way.
    await run.apply(
      { client: "window", ops: claim("b", 3).slice(1), seq: 2 },
      closing,
    );
    expect(run.onClaimsLeft).not.toHaveBeenCalled();

    leave(closing, run);
    expect(run.onClaimsLeft.mock.calls).toEqual([[["a"]]]);
  },
);

it("says which draft a window was sending as it closes, one it sent before the drafts were open too", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  const run = await launch(Promise.resolve());
  const closing = windowContents(1);
  const held = run.apply(
    {
      client: "window",
      ops: [
        {
          draft: { createdAt: 1, id: "a", updatedAt: 1, words: "a" },
          type: "create",
        },
        {
          at: 2,
          chatId: ChatIdSchema.parse("2026-12-20-trip"),
          id: "a",
          type: "claim",
          words: "a",
        },
      ],
      seq: 1,
    },
    closing,
  );
  run.open();
  await held;

  closing.emit("destroyed");
  expect(run.onClaimsLeft.mock.calls).toEqual([[["a"]]]);
});

describe("a window's changes sent while a launch's upgrades run, and the app quits", () => {
  it("are applied by the next launch once its drafts are open", async () => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    const { dataDir } = workspaceLayout(workspace.dir);
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(dataDir, "workspace.json"), "{}");
    // A quit approved during the upgrades: the start never settles.
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [
        {
          draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan" },
          type: "create",
        },
      ],
      seq: 1,
    });
    void first.apply({
      client: "window",
      ops: [
        {
          at: 2,
          id: "a",
          set: { words: "Plan the trip" },
          type: "update",
        },
      ],
      seq: 2,
    });

    const second = await launch(Promise.resolve());
    second.open();

    expect(await wordsOnceRead(second.drafts)).toEqual(["Plan the trip"]);
    expect(
      fs.readdirSync(
        path.join(workspace.dir, "machine", "waiting-ops", "drafts"),
      ),
    ).toEqual([]);
  });

  it("leave a draft changed since on another device as that device left it", async () => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ at: 2, id: "a", set: { words: "From the Mac" }, type: "update" }],
      seq: 1,
    });
    // The phone wrote the draft after the Mac's change was made.
    const folder = path.join(workspaceLayout(workspace.dir).draftsDir, "plan");
    fs.mkdirSync(folder, { recursive: true });
    const later = new Date(Date.now() + 60_000).toISOString().slice(0, 19);
    fs.writeFileSync(
      path.join(folder, "DRAFT.md"),
      `---\nid: a\ncreated: 2026-01-01T00:00:00Z\nupdated: ${later}Z\n---\nFrom the phone\n`,
    );

    const second = await launch(Promise.resolve());
    second.open();

    expect(await wordsOnceRead(second.drafts)).toEqual(["From the phone"]);
  });
});

describe("a quit with drafts it cannot save", () => {
  const waiting = () =>
    path.join(workspace.dir, "machine", "waiting-ops", "drafts");
  const draftsDir = () => workspaceLayout(workspace.dir).draftsDir;

  /**
   * A launch whose workspace goes away (a disk unplugged) after it saved one
   * draft, "Plan", with that draft written on and another begun since, that
   * quits. The workspace is back after it at another place, which the store
   * that quit, still in this process, does not write to.
   */
  async function quitWhileAway() {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    const { dataDir } = workspaceLayout(workspace.dir);
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(dataDir, "workspace.json"), "{}");
    const { apply, drafts, open } = await launch(Promise.resolve());
    open();
    await wordsOnceRead(drafts);
    const made = (id: string, words: string) =>
      ({
        draft: { createdAt: 1000, id, updatedAt: 1000, words },
        type: "create",
      }) as const;
    await apply({ client: "window", ops: [made("a", "Plan")], seq: 1 });
    copier?.stop();
    fs.renameSync(dataDir, `${dataDir} away`);
    await apply({
      client: "window",
      ops: [
        {
          at: 60_000,
          id: "a",
          set: { words: "Plan the trip" },
          type: "update",
        },
        made("b", "Buy paint"),
      ],
      seq: 2,
    });
    return {
      apply,
      /** Quits, with `meanwhile` what the windows send as they finish. */
      quit: async (meanwhile: DraftOpBatch["ops"] = []) => {
        // As the quit asks, at its start and as it exits.
        drafts.saveUnsavedDrafts();
        await apply({ client: "window", ops: meanwhile, seq: 3 });
        drafts.saveUnsavedDrafts();
        const left = workspace.dir;
        onTestFinished(() => {
          fs.rmSync(left, { force: true, recursive: true });
        });
        workspace.dir = fs.realpathSync(
          fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
        );
        fs.renameSync(
          `${dataDir} away`,
          workspaceLayout(workspace.dir).dataDir,
        );
        // Copied, since what quit has files open there, which hold a folder
        // in place on Windows.
        copyEntrySync(
          path.join(left, "machine"),
          path.join(workspace.dir, "machine"),
        );
      },
    };
  }

  const relaunched = async () => {
    const next = await launch(Promise.resolve());
    next.open();
    return wordsOnceRead(next.drafts);
  };

  it("has the next launch put their words back", async () => {
    const { quit } = await quitWhileAway();
    await quit();

    expect((await relaunched()).toSorted()).toEqual([
      "Buy paint",
      "Plan the trip",
    ]);
    const files = fs
      .readdirSync(draftsDir(), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"),
      );
    expect(files).toHaveLength(2);
    expect(files.join("\n")).toContain("Plan the trip");
    expect(fs.readdirSync(waiting())).toEqual([]);
  });

  it("has the next launch put back the last words a window sent as it closed", async () => {
    const { quit } = await quitWhileAway();
    await quit([
      {
        at: 61_000,
        id: "a",
        set: { words: "Plan the trip to Rome" },
        type: "update",
      },
      {
        at: 61_000,
        id: "b",
        set: { words: "Buy paint and brushes" },
        type: "update",
      },
    ]);

    expect((await relaunched()).toSorted()).toEqual([
      "Buy paint and brushes",
      "Plan the trip to Rome",
    ]);
  });

  it("leaves a draft sent as the quit went on out of the next launch", async () => {
    const { apply, quit } = await quitWhileAway();
    const chatId = ChatIdSchema.parse("1970-01-01-buy-paint");
    await apply({
      client: "window",
      ops: [{ at: 61_000, chatId, id: "b", type: "claim", words: "Buy paint" }],
      seq: 3,
    });
    await quit([{ id: "b", messageId: "msg_1", type: "sent" }]);

    expect(await relaunched()).toEqual(["Plan the trip"]);
  });

  it("leaves a draft written since as it is, with the words left in one beside it", async () => {
    const { quit } = await quitWhileAway();
    await quit();
    const [name = ""] = fs.readdirSync(draftsDir());
    const file = path.join(draftsDir(), name, "DRAFT.md");
    fs.writeFileSync(
      file,
      fs
        .readFileSync(file, "utf8")
        .replace(/updated: .*/, "updated: 1970-01-01T00:05:00Z")
        .replace("Plan", "Plan for Mars"),
    );

    expect((await relaunched()).toSorted()).toEqual([
      "Buy paint",
      "Plan for Mars",
      "Plan the trip",
    ]);
    expect(fs.readFileSync(file, "utf8")).toContain("Plan for Mars");
  });

  describe("and a next launch that can't save them either", () => {
    /** That launch, its drafts read, and what brings the workspace back. */
    async function launchedWhileAway() {
      const { quit } = await quitWhileAway();
      await quit();
      const { dataDir } = workspaceLayout(workspace.dir);
      fs.renameSync(dataDir, `${dataDir} away`);
      const run = await launch(Promise.resolve());
      run.open();
      expect((await wordsOnceRead(run.drafts)).toSorted()).toEqual([
        "Buy paint",
        "Plan the trip",
      ]);
      return {
        ...run,
        back: () => {
          copier?.stop();
          fs.rmSync(dataDir, { force: true, recursive: true });
          fs.renameSync(`${dataDir} away`, dataDir);
        },
      };
    }

    it("keeps them for the launch after, where that one ends with no quit", async () => {
      const { back } = await launchedWhileAway();
      back();

      expect((await relaunched()).toSorted()).toEqual([
        "Buy paint",
        "Plan the trip",
      ]);
      expect(fs.readdirSync(waiting())).toEqual([]);
    });

    it("keeps them until they are saved", async () => {
      const { apply, back } = await launchedWhileAway();
      const write = (seq: number) =>
        apply({
          client: "window",
          ops: ["a", "b"].map((id) => ({
            at: 70_000 + seq,
            id,
            set: { words: `Written ${seq.toString()}` },
            type: "update",
          })),
          seq,
        });
      await write(1);
      expect(fs.readdirSync(waiting())).toHaveLength(1);
      back();
      await write(2);

      expect(fs.readdirSync(waiting())).toEqual([]);
    });

    it("has its own quit keep them as they are by then", async () => {
      const { apply, back, drafts } = await launchedWhileAway();
      await apply({
        client: "window",
        ops: [
          {
            at: 70_000,
            id: "a",
            set: { words: "Plan the trip to Rome" },
            type: "update",
          },
          { id: "b", type: "remove" },
        ],
        seq: 1,
      });
      drafts.saveUnsavedDrafts();
      back();

      expect(await relaunched()).toEqual(["Plan the trip to Rome"]);
    });
  });

  it("logs it where the machine folder can't be written either", async () => {
    const { quit } = await quitWhileAway();
    fs.mkdirSync(path.join(workspace.dir, "machine"), { recursive: true });
    fs.writeFileSync(path.join(workspace.dir, "machine", "waiting-ops"), "");
    const { logger } = await import("../lib/electron-logger");

    await quit();

    expect(logger.error).toHaveBeenCalledWith(
      "Could not keep 2 unsaved draft(s) for the next launch",
    );
  });
});

it.each(["EACCES", "EPERM"])(
  "answers null for a file main may not read (%s), for the window to read",
  async (code) => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    await launch(Promise.resolve());
    const stage = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.stage)?.[1];
    const request = {
      content: { path: path.join(workspace.dir, "IMG_1.mov") },
      draftId: undefined,
      itemId: "a",
      name: "IMG_1.mov",
    };
    const copyFile = vi.spyOn(fs.promises, "copyFile");
    onTestFinished(() => {
      copyFile.mockRestore();
    });
    copyFile.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    await expect(stage?.({} as never, request)).resolves.toBeNull();

    // Any other failure is an error: the window's read would fail too.
    copyFile.mockRejectedValueOnce(
      Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }),
    );
    await expect(stage?.({} as never, request)).rejects.toThrow("ENOSPC");
  },
);
