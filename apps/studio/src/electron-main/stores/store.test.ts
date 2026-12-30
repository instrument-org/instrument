import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";

import {
  defineStore,
  flushStoreWrites,
  rememberStoreReads,
  STORE_WRITE_DELAY_MS,
} from "./store";

const Shape = z.object({
  list: z.array(z.string()).default([]),
  name: z.string().default("first"),
});
type Shape = z.output<typeof Shape>;

type Opened = ReturnType<ReturnType<typeof defineStore<Shape>>>;

/** Opens the store again each time it is called, as each launch does. */
const defineStoreAfresh =
  (options: Parameters<typeof defineStore<Shape>>[0]) => () =>
    defineStore<Shape>(options)();

/** Kept from before any test's fake timers. */
const setTimeoutNow = setTimeout;

let dir = "";
let reads = 0;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
  reads = 0;
});
afterEach(() => {
  flushStoreWrites();
  vi.useRealTimers();
  fs.rmSync(dir, { force: true, recursive: true });
});

const open = defineStoreAfresh(() => ({
  cwd: dir,
  name: "test",
  schema: Shape.transform((value) => {
    reads += 1;
    return value;
  }),
}));

it("reads its file on every get before reads are remembered", () => {
  const store = open();
  reads = 0;

  store.get("name");
  store.get("name");

  expect(reads).toBe(2);
});

describe("remembering reads", () => {
  beforeAll(() => {
    rememberStoreReads(() => true);
  });

  const copies = () =>
    fs
      .readdirSync(dir)
      .filter((name) => name.startsWith("test.json.unreadable-"))
      .map((name) => fs.readFileSync(path.join(dir, name), "utf8"));

  it("leaves a damaged file as it is until something is set", () => {
    const { path: file } = open();
    fs.writeFileSync(file, '{"name":"cut sh');

    expect(open().store).toEqual({ list: [], name: "first" });
    flushStoreWrites();

    expect(fs.readFileSync(file, "utf8")).toBe('{"name":"cut sh');
    expect(copies()).toEqual([]);
  });

  it("reads a file again that was refused, and saves over none of it", () => {
    const store = open();
    fs.writeFileSync(store.path, '{"name":"kept"}');
    const refused = vi.spyOn(fs, "readFileSync").mockImplementation(() => {
      throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    });
    expect(store.get("name")).toBe("first");
    refused.mockRestore();

    expect(store.get("name")).toBe("kept");
    store.set("list", ["a"]);
    flushStoreWrites();
    expect(open().store).toEqual({ list: ["a"], name: "kept" });
    expect(copies()).toEqual([]);
  });

  /** Has the next read of `file` refused, as when another program holds it. */
  const refuseNextRead = (file: string) => {
    const read = fs.readFileSync;
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((
      ...args: Parameters<typeof read>
    ) => {
      if (args[0] !== file) {
        return read(...args);
      }
      spy.mockRestore();
      throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    }) as typeof read);
  };

  it("saves over what it last wrote when the read a set makes is refused", () => {
    const store = open();
    store.set("name", "kept");
    flushStoreWrites();

    refuseNextRead(store.path);
    store.set("list", ["a"]);
    flushStoreWrites();

    expect(open().store).toEqual({ list: ["a"], name: "kept" });
    expect(copies()).toEqual([]);
  });

  it("leaves a whole file as it is when what was set was set over a refused read of it", () => {
    const store = open();
    fs.writeFileSync(store.path, '{"name":"from elsewhere"}');

    refuseNextRead(store.path);
    store.set("list", ["a"]);
    const heard = vi.fn();
    store.onDidChange("name", heard);
    flushStoreWrites();

    expect(fs.readFileSync(store.path, "utf8")).toBe(
      '{"name":"from elsewhere"}',
    );
    expect(heard).toHaveBeenCalledWith("from elsewhere", "first");
    store.set("list", ["b"]);
    flushStoreWrites();
    expect(open().store).toEqual({ list: ["b"], name: "from elsewhere" });
    expect(copies()).toEqual([]);
  });

  it("removes the copies of a store that is cleared", () => {
    const { path: file } = open();
    fs.writeFileSync(file, "damaged");
    open().set("name", "second");
    flushStoreWrites();
    expect(copies()).toEqual(["damaged"]);

    fs.writeFileSync(file, "damaged again");
    const store = open();
    store.clear();
    flushStoreWrites();

    expect(copies()).toEqual([]);
    expect(store.store).toEqual({ list: [], name: "first" });
  });

  it("answers repeated gets without reading the file", () => {
    const store = open();
    store.get("name");
    reads = 0;

    store.get("name");
    store.get("list");

    expect(reads).toBe(0);
  });

  it("reads what it wrote once, through its deserialize", () => {
    const store = open();
    store.set("name", "second");
    flushStoreWrites();
    reads = 0;

    expect(store.get("name")).toBe("second");
    expect(store.get("name")).toBe("second");
    expect(reads).toBe(1);
  });

  it("reads a file another writer changed", () => {
    const store = open();
    store.get("name");

    fs.writeFileSync(
      store.path,
      JSON.stringify({ list: [], name: "from elsewhere" }),
    );

    expect(store.get("name")).toBe("from elsewhere");
  });

  it("reads a file another store on it wrote", () => {
    const one = open();
    const other = open();
    one.get("name");

    other.set("name", "other");

    expect(one.get("name")).toBe("other");
  });

  it("answers a copy, so changing a value read changes nothing stored", () => {
    const store = open();

    store.get("list").push("stray");

    expect(store.get("list")).toEqual([]);
  });

  it("tells change listeners the old and new value", () => {
    const store = open();
    const changes: [unknown, unknown][] = [];
    store.onDidChange("list", (now, before) => changes.push([now, before]));

    store.set("list", ["a"]);
    store.set("list", ["a", "b"]);

    expect(changes).toEqual([
      [["a"], []],
      [["a", "b"], ["a"]],
    ]);
  });

  describe("writing later", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    const onDisk = (store: Opened): unknown =>
      JSON.parse(fs.readFileSync(store.path, "utf8"));

    /** Lets the waiting writes start, then waits for the store's file to hold `value`. */
    const landed = async (store: Opened, value: Partial<Shape>) => {
      vi.advanceTimersByTime(STORE_WRITE_DELAY_MS);
      await vi.waitFor(() => {
        expect(onDisk(store)).toMatchObject(value);
      });
    };

    it("answers a set at once and writes it a beat later", async () => {
      const store = open();

      store.set("name", "second");

      expect(store.get("name")).toBe("second");
      expect(onDisk(store)).toMatchObject({ name: "first" });
      await landed(store, { name: "second" });
    });

    it("copies a damaged file aside before the write a beat later", async () => {
      fs.writeFileSync(open().path, "damaged");
      const store = open();

      store.set("name", "second");
      await landed(store, { name: "second" });

      expect(copies()).toEqual(["damaged"]);
    });

    it("drops what was set over a refused read of a whole file, a beat later", async () => {
      const store = open();
      fs.writeFileSync(store.path, '{"name":"from elsewhere"}');

      refuseNextRead(store.path);
      store.set("list", ["a"]);
      expect(store.store).toEqual({ list: ["a"], name: "first" });
      vi.advanceTimersByTime(STORE_WRITE_DELAY_MS);

      await vi.waitFor(() => {
        expect(store.store).toEqual({ list: [], name: "from elsewhere" });
      });
      expect(copies()).toEqual([]);
    });

    it("writes nothing over a damaged file it could not copy, until it can", async () => {
      fs.writeFileSync(open().path, "damaged");
      const store = open();
      store.set("name", "second");
      const full = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
        throw Object.assign(new Error("ENOSPC: no space"), { code: "ENOSPC" });
      });
      flushStoreWrites();
      full.mockRestore();
      expect(fs.readFileSync(store.path, "utf8")).toBe("damaged");

      store.set("name", "third");
      await landed(store, { name: "third" });
      expect(copies()).toEqual(["damaged"]);
    });

    it("writes the sets of one beat once", async () => {
      let writes = 0;
      const store = defineStore<Shape>(() => ({
        cwd: dir,
        defaults: { list: [], name: "first" },
        deserialize: (text) => JSON.parse(text) as Shape,
        fileExtension: "json",
        name: "test",
        prepare: () => Promise.resolve(),
        serialize: (value) => {
          writes += 1;
          return JSON.stringify(value);
        },
      }))();
      writes = 0;

      store.set("name", "second");
      store.set("list", ["a"]);
      store.set("name", "third");
      await landed(store, { name: "third" });

      expect(writes).toBe(1);
      expect(onDisk(store)).toEqual({ list: ["a"], name: "third" });
    });

    it("writes what is waiting at once on a flush, over a write on its way", async () => {
      const store = open();
      store.set("name", "second");
      vi.advanceTimersByTime(STORE_WRITE_DELAY_MS);

      store.set("name", "third");
      flushStoreWrites();
      expect(onDisk(store)).toMatchObject({ name: "third" });

      // The write of "second" that was on its way finishes without landing:
      // it ends by removing its temporary file.
      const removed = vi.spyOn(fs.promises, "rm");
      await vi.waitFor(() => {
        expect(removed).toHaveBeenCalled();
      });
      await removed.mock.results[0]?.value;
      removed.mockRestore();
      expect(onDisk(store)).toMatchObject({ name: "third" });
    });

    it("writes again after a write that failed", async () => {
      const store = open();
      const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      });
      const removed = vi.spyOn(fs.promises, "rm");
      store.set("name", "second");
      vi.advanceTimersByTime(STORE_WRITE_DELAY_MS);
      await vi.waitFor(() => {
        expect(removed).toHaveBeenCalled();
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(rename).toHaveBeenCalledOnce();
      removed.mockRestore();

      // Long enough for any wait before the next try.
      for (let each = 0; each < 20; each += 1) {
        vi.advanceTimersByTime(60_000);
        await new Promise((resolve) => setTimeoutNow(resolve, 5));
      }
      rename.mockRestore();

      expect(onDisk(store)).toMatchObject({ name: "second" });
    });

    it("writes the bytes electron-store's own write does", async () => {
      const later = open();
      later.set("list", ["a", "b"]);
      await landed(later, { list: ["a", "b"] });
      const text = fs.readFileSync(later.path, "utf8");

      fs.rmSync(later.path);
      const now = open();
      now.set("list", ["a", "b"]);
      flushStoreWrites();

      expect(fs.readFileSync(now.path, "utf8")).toBe(text);
    });

    it("writes over a write from elsewhere that lands while its own waits", async () => {
      const store = open();
      store.set("name", "ours");

      fs.writeFileSync(
        store.path,
        JSON.stringify({ list: [], name: "from elsewhere" }),
      );

      expect(store.get("name")).toBe("ours");
      await landed(store, { name: "ours" });
    });

    it("reads back an encrypted store's file", async () => {
      const key = crypto.randomBytes(32);
      const openEncrypted = defineStoreAfresh(() => ({
        cwd: dir,
        defaults: { list: [], name: "first" },
        deserialize: (text) => {
          const [iv = "", data = ""] = text.split(":");
          const decipher = crypto.createDecipheriv(
            "aes-256-cbc",
            key,
            Buffer.from(iv, "base64"),
          );
          return JSON.parse(
            decipher.update(data, "base64", "utf8") + decipher.final("utf8"),
          ) as Shape;
        },
        fileExtension: "json",
        name: "secret",
        prepare: () => Promise.resolve(),
        serialize: (value) => {
          const iv = crypto.randomBytes(16);
          const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
          const data =
            cipher.update(JSON.stringify(value), "utf8", "base64") +
            cipher.final("base64");
          return `${iv.toString("base64")}:${data}`;
        },
      }));
      const store = openEncrypted();
      const before = fs.readFileSync(store.path, "utf8");

      store.set("name", "hidden");
      vi.advanceTimersByTime(STORE_WRITE_DELAY_MS);
      await vi.waitFor(() => {
        expect(fs.readFileSync(store.path, "utf8")).not.toBe(before);
      });

      expect(fs.readFileSync(store.path, "utf8")).not.toContain("hidden");
      expect(openEncrypted().get("name")).toBe("hidden");
    });
  });
});
