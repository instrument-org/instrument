import { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { stuckFile } from "../../test/helpers/stuck-file";
import { writeWorkspaceRecord } from "../../test/helpers/workspace-record";
import {
  forgetMemories,
  forgetMemory,
  listDeletedMemories,
  putBackMemories,
  listMemories,
  listMemoriesAtHand,
  memoryDigests,
  MemoryNotAtHand,
  memoryHeadline,
  MemoryNameSchema,
  readMemory,
  saveMemory,
} from "./store";
import { installFileChecks } from "../workspace-files";
import { workspacePlaces } from "../workspace-places";
import { workspaceLayout } from "../workspace-layout";
import { heldStore } from "../synced-store/held-stores";
import {
  readMemoryCleanUpSince,
  readMemoryRecords,
  writeMemoryCleanUpSince,
} from "./memory-records";
import { type WorkspaceTrash } from "../workspace-trash";
import { STUB_TRASH } from "../../test/helpers/stub-trash";

/** The workspace, whose `.instrument/devices/` holds the memory store. */
let root: string;
/** Its `Memory/`. */
let dir: AbsolutePath;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "memory-store-test-"));
  dir = AbsolutePathSchema.parse(path.join(root, "Memory"));
  await writeWorkspaceRecord(root);
  await fs.mkdir(dir);
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

describe("MemoryNameSchema", () => {
  it.each(["pacific-time", "no-stevia", "roofer", "a1-b2"])(
    "takes %j",
    (name) => {
      expect(MemoryNameSchema.safeParse(name).success).toBe(true);
    },
  );

  it.each([
    "Pacific Time",
    "-leading",
    "trailing-",
    "two--hyphens",
    "",
    "ünïcode",
  ])("refuses %j", (name) => {
    expect(MemoryNameSchema.safeParse(name).success).toBe(false);
  });
});

describe("saveMemory", () => {
  it("writes a file of the memory's text alone, keeps its source in the store, and lists it back", async () => {
    const saved = await saveMemory(dir, {
      chat: ChatIdSchema.parse("2026-10-21-roofer-call"),
      name: "pacific-time",
      text: "You are on Pacific time and mornings are best for calls.",
    });

    expect(saved.replaced).toBe(false);
    expect(saved.memory.path).toBe(path.join(dir, "pacific-time.md"));
    expect(await fs.readFile(saved.memory.path, "utf8")).toBe(
      "You are on Pacific time and mornings are best for calls.\n",
    );
    expect((await readMemoryRecords(dir)).get("pacific-time.md")).toEqual({
      chat: "2026-10-21-roofer-call",
      updated: new Date(saved.memory.at).toISOString().replace(".000Z", "Z"),
    });

    const listed = await listMemories(dir);
    expect(listed).toEqual([saved.memory]);
    expect(await readMemory(dir, "pacific-time")).toEqual(saved.memory);
  });

  it("replaces what a name held, which is how a memory is corrected", async () => {
    await saveMemory(dir, { name: "sweetener", text: "No stevia." });

    const corrected = await saveMemory(dir, {
      name: "sweetener",
      text: "Stevia is fine; sucralose gives you headaches.",
    });

    expect(corrected.replaced).toBe(true);
    const listed = await listMemories(dir);
    expect(listed.map((memory) => memory.text)).toEqual([
      "Stevia is fine; sucralose gives you headaches.",
    ]);
  });

  it("keeps front matter it does not write when a memory is corrected", async () => {
    const file = path.join(dir, "sweetener.md");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      file,
      [
        "---",
        "updated: 2026-10-14T18:22:04Z",
        "project: Kitchen",
        "---",
        "No stevia.",
        "",
      ].join("\n"),
      "utf8",
    );

    await saveMemory(dir, { name: "sweetener", text: "Stevia is fine." });

    expect(await fs.readFile(file, "utf8")).toMatchInlineSnapshot(`
      "---
      project: Kitchen
      ---
      Stevia is fine.
      "
    `);
  });

  it("refuses an empty memory, a bad name, and one past the ceiling", async () => {
    await expect(saveMemory(dir, { name: "x", text: "  " })).rejects.toThrow(
      "needs some text",
    );
    await expect(
      saveMemory(dir, { name: "../outside", text: "fine" }),
    ).rejects.toThrow("not a name a memory can have");
    await expect(
      saveMemory(dir, { name: "long", text: "x".repeat(2001) }),
    ).rejects.toThrow("at most 2000");
    expect(await listMemories(dir)).toEqual([]);
  });

  it.each([
    ["its address", "instrument://chat/2026-10-21-zevia"],
    ["a bare id", "2026-10-21-zevia"],
  ])("reads the chat named by %s", async (_name, chat) => {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "zevia.md"),
      `---\nchat: ${chat}\nupdated: 2026-10-21T15:04:11Z\n---\nZevia is back in.\n`,
    );

    expect(await readMemory(dir, "zevia")).toMatchObject({
      at: Date.parse("2026-10-21T15:04:11Z"),
      chat: "2026-10-21-zevia",
    });
  });
});

describe("listMemories", () => {
  it("is empty where the workspace has no memory folder yet", async () => {
    await fs.rmdir(dir);
    expect(await listMemories(dir)).toEqual([]);
  });

  it("reads a file the user wrote by hand, with no frontmatter", async () => {
    await fs.writeFile(
      path.join(dir, "address.md"),
      "Your address is 1420 Alder St, Portland.\n",
    );

    const [memory] = await listMemories(dir);
    expect(memory).toMatchObject({
      name: "address",
      text: "Your address is 1420 Alder St, Portland.",
    });
    expect(memory?.chat).toBeUndefined();
    expect(memory?.at).toBeGreaterThan(0);
  });

  it("orders newest first and skips what is not a memory", async () => {
    await fs.writeFile(
      path.join(dir, "older.md"),
      "---\nupdated: 2026-01-01T00:00:00Z\n---\nOlder.\n",
    );
    await fs.writeFile(
      path.join(dir, "newer.md"),
      "---\nupdated: 2026-02-01T00:00:00Z\n---\nNewer.\n",
    );
    await fs.writeFile(path.join(dir, ".DS_Store"), "");
    await fs.writeFile(path.join(dir, "notes.txt"), "not a memory");
    await fs.writeFile(path.join(dir, "empty.md"), "---\nat: x\n---\n\n");
    await fs.mkdir(path.join(dir, "folder.md"));

    const listed = await listMemories(dir);
    expect(listed.map((memory) => memory.name)).toEqual(["newer", "older"]);
  });
});

describe("forgetMemory", () => {
  it("deletes the file and its record, and hands back what it held", async () => {
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });

    const forgotten = await forgetMemory(dir, "roofer", { trash: STUB_TRASH });

    expect(forgotten?.text).toBe("Your roofer is Dave.");
    expect(await listMemories(dir)).toEqual([]);
    expect((await readMemoryRecords(dir)).has("roofer.md")).toBe(false);
    expect(
      await forgetMemory(dir, "roofer", { trash: STUB_TRASH }),
    ).toBeUndefined();
  });
});

describe("forgetMemories", () => {
  it("drops several at once and says what they held", async () => {
    await saveMemory(dir, { name: "one", text: "One." });
    await saveMemory(dir, { name: "two", text: "Two." });
    await saveMemory(dir, { name: "three", text: "Three." });

    const forgotten = await forgetMemories(dir, ["one", "three", "missing"], {
      trash: STUB_TRASH,
    });

    expect(forgotten.map((memory) => memory.name)).toEqual(["one", "three"]);
    const left = await listMemories(dir);
    expect(left.map((memory) => memory.name)).toEqual(["two"]);
  });

  it("does nothing for names it does not hold", async () => {
    await saveMemory(dir, { name: "one", text: "One." });

    expect(await forgetMemories(dir, ["nope"], { trash: STUB_TRASH })).toEqual(
      [],
    );
    const left = await listMemories(dir);
    expect(left).toHaveLength(1);
  });

  it("reads and forgets a file by the name the person gave it", async () => {
    const name = "pacific-time (Sam's conflicted copy)";
    await fs.writeFile(path.join(dir, `${name}.md`), "Mornings are best.\n");

    expect((await readMemory(dir, name))?.text).toBe("Mornings are best.");
    expect(
      await forgetMemories(dir, [name], { trash: STUB_TRASH }),
    ).toMatchObject([{ name }]);
    expect(await listMemories(dir)).toEqual([]);
  });

  // The name is joined onto the folder, so one with a path in it is refused:
  // `..` would otherwise reach out of the folder to any Markdown file, and
  // forget would delete it.
  it("refuses a name that would read or delete outside the folder", async () => {
    const outside = path.join(dir, "..", `outside-${path.basename(dir)}.md`);
    await fs.writeFile(outside, "Not a memory.\n");
    try {
      const escaped = `../outside-${path.basename(dir)}`;
      expect(await readMemory(dir, escaped)).toBeUndefined();
      expect(
        await forgetMemories(dir, [escaped], { trash: STUB_TRASH }),
      ).toEqual([]);
      expect(
        await forgetMemory(dir, escaped, { trash: STUB_TRASH }),
      ).toBeUndefined();
      expect(await fs.readFile(outside, "utf8")).toBe("Not a memory.\n");
    } finally {
      await fs.rm(outside, { force: true });
    }
  });
});

describe("forgetting or putting back some of several", () => {
  it("tells of each one that went, then throws for the one that did not", async () => {
    await saveMemory(dir, { name: "one", text: "One." });
    await saveMemory(dir, { name: "two", text: "Two." });
    const trash: WorkspaceTrash = {
      putBack: async (id) => {
        if (id === "two") {
          throw new Error("No longer in the Trash");
        }
      },
      move: async (item) => {
        if (item.endsWith("two.md")) {
          throw new Error("The Trash is full");
        }
        await fs.rm(item);
        return null;
      },
    };
    const forgotten: string[] = [];
    await expect(
      forgetMemories(dir, ["one", "two"], {
        onForgotten: (name) => forgotten.push(name),
        trash,
      }),
    ).rejects.toThrow("The Trash is full");
    expect(forgotten).toEqual(["one"]);
    expect((await listMemories(dir)).map((memory) => memory.name)).toEqual([
      "two",
    ]);

    const back: string[] = [];
    await expect(
      putBackMemories(
        dir,
        [
          { at: 0, name: "one", putBack: "one" },
          { at: 0, name: "two", putBack: "two" },
        ],
        { onPutBack: (name) => back.push(name), trash },
      ),
    ).rejects.toThrow("No longer in the Trash");
    expect(back).toEqual(["one"]);
  });
});

describe("putBackMemories", () => {
  it("puts forgotten memories back from the Trash with the chat and date they had", async () => {
    const chat = ChatIdSchema.parse("2026-09-24-roof");
    await saveMemory(dir, {
      chat,
      name: "roofer",
      text: "Your roofer is Dave.",
    });
    const [before] = await listMemories(dir);
    const bin = path.join(root, "bin");
    await fs.mkdir(bin);
    const inBin = new Map<string, string>();
    const trash: WorkspaceTrash = {
      putBack: async (id) => {
        await fs.rename(path.join(bin, id), inBin.get(id) ?? "");
      },
      move: async (item) => {
        inBin.set("roofer", item);
        await fs.rename(item, path.join(bin, "roofer"));
        return "roofer";
      },
    };
    const forgotten = await forgetMemories(dir, ["roofer"], { trash });
    expect(forgotten.map((memory) => memory.putBack)).toEqual(["roofer"]);
    expect(await listMemories(dir)).toEqual([]);

    await putBackMemories(
      dir,
      forgotten.map(({ at, chat: from, name, putBack }) => ({
        at,
        ...(from ? { chat: from } : {}),
        name,
        putBack: putBack ?? "",
      })),
      { trash },
    );

    expect(await listMemories(dir)).toEqual([before]);
  });
});

describe("memoryDigests", () => {
  it("is empty for nothing, and a memory's digest moves only when it changes", async () => {
    expect(memoryDigests([])).toEqual({});

    await saveMemory(dir, { name: "one", text: "One." });
    await saveMemory(dir, { name: "two", text: "Two." });
    const first = memoryDigests(await listMemories(dir));
    expect(Object.keys(first).sort()).toEqual(["one", "two"]);

    await saveMemory(dir, { name: "one", text: "One, corrected." });
    const second = memoryDigests(await listMemories(dir));
    expect(second.one).not.toBe(first.one);
    expect(second.two).toBe(first.two);

    await forgetMemory(dir, "one", { trash: STUB_TRASH });
    expect(memoryDigests(await listMemories(dir))).toEqual({ two: first.two });
  });
});

describe("listDeletedMemories", () => {
  const forget = (name: string, by?: "run") =>
    forgetMemory(dir, name, { by, trash: STUB_TRASH });
  const names = async () =>
    (await listDeletedMemories(dir)).map(({ name }) => name);

  afterEach(() => {
    vi.useRealTimers();
  });

  it("names what the person deleted and when, newest first, a file they wrote by hand included", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime("2026-12-01T09:00:00Z");
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
    await fs.writeFile(path.join(dir, "My sizes.md"), "Shoes are a 9.\n");
    vi.setSystemTime("2026-12-02T09:00:00Z");
    await forget("roofer");
    vi.setSystemTime("2026-12-03T09:00:00Z");
    await forget("My sizes");

    expect(await listDeletedMemories(dir)).toEqual([
      // Just after the record it is given first, having none.
      { at: new Date("2026-12-03T09:00:00.001Z"), name: "My sizes" },
      { at: new Date("2026-12-02T09:00:00Z"), name: "roofer" },
    ]);
  });

  it("leaves out what a run forgot by itself, and still has what the person deleted before a run saved and forgot it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime("2026-12-01T09:00:00Z");
    await saveMemory(dir, { name: "best-call-time", text: "Mornings." });
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
    vi.setSystemTime("2026-12-02T09:00:00Z");
    await forget("roofer");
    vi.setSystemTime("2026-12-03T09:00:00Z");
    await forget("best-call-time", "run");
    await saveMemory(dir, {
      by: "run",
      name: "roofer",
      text: "Your roofer is Dave.",
    });
    expect(await names()).toEqual([]);
    vi.setSystemTime("2026-12-04T09:00:00Z");
    await forget("roofer", "run");

    expect(await listDeletedMemories(dir)).toEqual([
      { at: new Date("2026-12-02T09:00:00Z"), name: "roofer" },
    ]);
  });

  it.each([
    {
      back: () =>
        saveMemory(dir, { name: "roofer", text: "Your roofer is Sam." }),
      how: "is saved again under its name",
    },
    {
      back: () =>
        putBackMemories(dir, [{ at: 0, name: "roofer", putBack: "roofer" }], {
          trash: {
            putBack: () =>
              fs.writeFile(path.join(dir, "roofer.md"), "Your roofer is Dave."),
          },
        }),
      how: "comes back with Undo",
    },
  ])(
    "drops a memory that $how, for good where a run forgets it later",
    async ({ back }) => {
      await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
      await forget("roofer");
      expect(await names()).toEqual(["roofer"]);

      await back();
      expect(await names()).toEqual([]);
      await forget("roofer", "run");
      expect(await names()).toEqual([]);
    },
  );

  it("leaves out a name the person has since written a file under", async () => {
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
    await forget("roofer");
    await fs.writeFile(path.join(dir, "roofer.md"), "Sam does the roof.\n");

    expect(await names()).toEqual([]);
  });

  it("has what was deleted on another computer, on a build that says nothing of who did", async () => {
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
    await fs.rm(path.join(dir, "roofer.md"));
    const at = new Date(Date.now() + 60_000);
    const devicesDir = workspaceLayout(root).devicesDir;
    await fs.mkdir(path.join(devicesDir, "dev_BBBBBBBB"), { recursive: true });
    await fs.writeFile(
      path.join(devicesDir, "dev_BBBBBBBB", "memory.jsonl"),
      `${JSON.stringify({ at, device: "dev_BBBBBBBB", key: "roofer.md", seq: 0, t: "del" })}\n`,
    );
    const store = await heldStore("memory", {
      device: workspacePlaces().deviceId,
      rootDir: root,
    });
    await store.look();

    expect(await listDeletedMemories(dir)).toEqual([{ at, name: "roofer" }]);
  });
});

describe("a memory's record", () => {
  it("keeps a field a newer build added through a save", async () => {
    await saveMemory(dir, { name: "roofer", text: "Your roofer is Dave." });
    const store = await heldStore("memory", {
      device: workspacePlaces().deviceId,
      rootDir: root,
    });
    await store.apply([
      {
        key: "roofer.md",
        t: "set",
        value: {
          ...(await readMemoryRecords(dir)).get("roofer.md"),
          source: "import",
        },
      },
    ]);

    await saveMemory(dir, { name: "roofer", text: "Your roofer is Sam." });

    expect(store.get("roofer.md")).toMatchObject({ source: "import" });
  });
});

describe("the clean-up mark", () => {
  it("is kept in the memory store beside the records without being one", async () => {
    expect(await readMemoryCleanUpSince(dir)).toBe(0);
    await saveMemory(dir, { name: "pacific-time", text: "Pacific time." });
    const since = Date.parse("2026-12-16T12:00:00.000Z");
    await writeMemoryCleanUpSince(dir, since);

    expect(await readMemoryCleanUpSince(dir)).toBe(since);
    expect([...(await readMemoryRecords(dir)).keys()]).toEqual([
      "pacific-time.md",
    ]);
    expect((await listMemories(dir)).map((memory) => memory.name)).toEqual([
      "pacific-time",
    ]);
  });
});

describe("memoryHeadline", () => {
  it("is the first line", () => {
    expect(
      memoryHeadline("You like the short answer first.\n\nThe reasons after."),
    ).toBe("You like the short answer first.");
  });
});

describe("listMemoriesAtHand", () => {
  it.skipIf(process.platform === "win32")(
    "lists the others at once while one memory's file never reads, and refuses that one at once after",
    async () => {
      await fs.writeFile(path.join(dir, "roofer.md"), "Your roofer is Dave.\n");
      const stuck = stuckFile(path.join(dir, "pacific-time.md"));
      // The pipe plays the read; a file kept by name only lists as a file.
      const { isFile } = Dirent.prototype;
      vi.spyOn(Dirent.prototype, "isFile").mockImplementation(
        function (this: Dirent) {
          return this.name === "pacific-time.md" || isFile.call(this);
        },
      );
      const restoreChecks = installFileChecks({
        cloudServiceOf: () => "icloud-drive",
      });
      try {
        const listed = await listMemoriesAtHand(dir, { withinMs: 50 });
        expect(listed.memories.map((memory) => memory.name)).toEqual([
          "roofer",
        ]);
        expect(listed.notAtHand).toEqual(["pacific-time"]);
        // The read still under way is not waited on again.
        const started = Date.now();
        await expect(readMemory(dir, "pacific-time")).rejects.toThrow(
          MemoryNotAtHand,
        );
        expect(Date.now() - started).toBeLessThan(50);
      } finally {
        restoreChecks();
        vi.restoreAllMocks();
        await stuck.releaseRead();
      }
    },
  );

  it("asks for a memory iCloud keeps as a placeholder without reading it", async () => {
    await fs.writeFile(path.join(dir, "roofer.md"), "Your roofer is Dave.\n");
    await fs.writeFile(path.join(dir, ".pacific-time.md.icloud"), "bplist00");
    const requestDownload = vi.fn(async () => undefined);
    const restoreChecks = installFileChecks({ requestDownload });
    try {
      const listed = await listMemoriesAtHand(dir);
      expect(listed.memories.map((memory) => memory.name)).toEqual(["roofer"]);
      expect(listed.notAtHand).toEqual(["pacific-time"]);
      expect(requestDownload).toHaveBeenCalledWith(
        path.join(dir, "pacific-time.md"),
      );
    } finally {
      restoreChecks();
    }
  });

  it.runIf(process.platform === "darwin")(
    "asks for a memory whose contents are only in the cloud without reading it",
    async () => {
      const file = path.join(dir, "pacific-time.md");
      await fs.writeFile(file, "You are on Pacific time.\n");
      const stat = fs.stat.bind(fs);
      vi.spyOn(fs, "stat").mockImplementation(async (at, ...rest) => {
        const stats = await stat(at, ...rest);
        // What macOS says of a dataless file: contents, and no blocks on disk.
        if (at === file && stats) {
          stats.blocks = typeof stats.blocks === "bigint" ? 0n : 0;
        }
        return stats;
      });
      const readFile = vi.spyOn(fs, "readFile");
      const requestDownload = vi.fn(async () => undefined);
      const restoreChecks = installFileChecks({ requestDownload });
      try {
        expect(await listMemoriesAtHand(dir)).toEqual({
          memories: [],
          notAtHand: ["pacific-time"],
          unreadable: [],
        });
        expect(readFile).not.toHaveBeenCalled();
        expect(requestDownload).toHaveBeenCalledWith(file);
      } finally {
        vi.restoreAllMocks();
        restoreChecks();
      }
    },
  );
});

describe("memory that can't be looked at", () => {
  beforeEach(async () => {
    await saveMemory(dir, { name: "address", text: "Portland." });
    await saveMemory(dir, { name: "roofer", text: "Dale." });
  });

  it("throws while the workspace is away, which says nothing of what it has", async () => {
    // Its record and `Memory/`, as neither is there on a disk unplugged: Windows
    // renames no folder with a file open in it.
    await fs.rm(workspaceLayout(root).identityFile);
    await fs.rm(dir, { recursive: true });

    await expect(listMemories(dir)).rejects.toThrow("ENOENT");
    await expect(readMemory(dir, "roofer")).rejects.toThrow("ENOENT");
  });

  it("throws where a sync service took the workspace's files and left its folders", async () => {
    await fs.rm(workspaceLayout(root).identityFile);
    await fs.rm(path.join(dir, "roofer.md"));

    await expect(listMemories(dir)).rejects.toThrow("away");
  });

  it.skipIf(process.platform === "win32")(
    "throws where the folder can't be listed",
    async () => {
      await fs.chmod(dir, 0o000);
      try {
        await expect(listMemories(dir)).rejects.toThrow("EACCES");
      } finally {
        await fs.chmod(dir, 0o755);
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "names a memory whose file can't be read, and lists the others",
    async () => {
      await fs.chmod(path.join(dir, "roofer.md"), 0o000);

      const listed = await listMemoriesAtHand(dir);

      expect(listed.memories.map((memory) => memory.name)).toEqual(["address"]);
      expect(listed).toMatchObject({ notAtHand: [], unreadable: ["roofer"] });
      await expect(readMemory(dir, "roofer")).rejects.toThrow("EACCES");
    },
  );
});

describe("saveMemory over a file not on this computer yet", () => {
  it("refuses rather than writing over what it holds", async () => {
    await fs.writeFile(path.join(dir, ".pacific-time.md.icloud"), "bplist00");
    await expect(
      saveMemory(dir, {
        name: "pacific-time",
        text: "You are on Eastern time.",
      }),
    ).rejects.toThrow(MemoryNotAtHand);
    await expect(fs.stat(path.join(dir, "pacific-time.md"))).rejects.toThrow();
  });
});

describe.skipIf(process.platform === "win32")(
  "a link in the memory folder",
  () => {
    it("reads no memory through a link at its name", async () => {
      const closed = path.join(root, "closed");
      await fs.mkdir(closed);
      await fs.writeFile(path.join(closed, "key.md"), "secret text");
      await fs.symlink(path.join(closed, "key.md"), path.join(dir, "k.md"));

      expect(await readMemory(dir, "k")).toBeUndefined();
    });

    it("refuses to save into a memory folder that is a link", async () => {
      const closed = path.join(root, "closed");
      await fs.mkdir(closed);
      await fs.writeFile(path.join(closed, "notes.md"), "theirs\n");
      await fs.rm(dir, { recursive: true });
      await fs.symlink(closed, dir);

      await expect(
        saveMemory(dir, { name: "notes", text: "mine" }),
      ).rejects.toThrow(/symbolic link/);
      expect(await fs.readFile(path.join(closed, "notes.md"), "utf8")).toBe(
        "theirs\n",
      );
    });
  },
);
