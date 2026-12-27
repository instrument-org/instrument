import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { decryptions, encryption } = vi.hoisted(() => ({
  decryptions: { count: 0 },
  encryption: { available: true },
}));

// A packaged build's path. safeStorage stands in as a reversible base64 that
// refuses anything this "computer" did not encrypt, as a file from another
// build's keyring would be refused.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("electron", () => ({
  default: {},
  safeStorage: {
    decryptStringAsync: (buffer: Buffer) => {
      decryptions.count += 1;
      const text = buffer.toString("utf8");
      return text.startsWith("ours:")
        ? Promise.resolve({
            result: text.slice("ours:".length),
            shouldReEncrypt: false,
          })
        : Promise.reject(new Error("Error while decrypting the ciphertext"));
    },
    encryptStringAsync: (text: string) =>
      encryption.available
        ? Promise.resolve(Buffer.from(`ours:${text}`, "utf8"))
        : Promise.reject(new Error("Error while encrypting the text")),
  },
}));

const Shape = z.object({ token: z.string().optional() });
type Shape = z.output<typeof Shape>;

const log = { error: vi.fn() };
let dir = "";
const file = () => path.join(dir, "keys.json.enc");
const encrypted = (text: string) => Buffer.from(text).toString("base64");

/** A launch: the modules loaded fresh, the keyring asked for, then the store on the file. */
async function launch() {
  vi.resetModules();
  const keys = await import("./key-file");
  const stores = await import("@/electron-main/stores/store");
  await keys.openKeyring([file()]);
  stores.rememberStoreReads(() => keys.canSaveKeys());
  const store = stores.defineStore<Shape>(() => ({
    cwd: dir,
    deserialize: keys.keyFileDeserializer<Shape>({
      fallback: () => ({}),
      log,
      lost: "its sign-ins",
      name: "the test store",
      parse: (json) => Shape.parse(json),
    }),
    fileExtension: "json.enc",
    name: "keys",
    ...keys.keyFileWriter({ dir: () => dir, log, name: "keys" }),
  }))();
  /** Ends the launch as the process's exit does: what is waiting is written, synchronously. */
  const quit = async () => {
    await new Promise(setImmediate);
    stores.flushStoreWrites();
  };
  return { ...keys, quit, store };
}

const asides = () =>
  fs.readdirSync(dir).filter((name) => name.includes(".unreadable-"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-file-"));
  decryptions.count = 0;
  encryption.available = true;
  log.error.mockClear();
});
afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("a key file", () => {
  it("reads back on the next launch, through the write a quit makes", async () => {
    const first = await launch();
    first.store.set("token", "t1");
    first.store.set("token", "t2");
    expect(first.store.get("token")).toBe("t2");
    await first.quit();

    expect(fs.readFileSync(file(), "utf8")).toBe(
      encrypted('ours:{"token":"t2"}'),
    );
    expect((await launch()).store.get("token")).toBe("t2");
    expect(asides()).toEqual([]);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("reads and saves after more values than it keeps encrypted", async () => {
    const { quit, store } = await launch();
    for (let at = 0; at < 30; at += 1) {
      store.set("token", `t${at.toString()}`);
      await quit();
      expect(store.get("token")).toBe(`t${at.toString()}`);
    }
    // Two values in turn, the first of them never long out of use.
    for (let at = 0; at < 12; at += 1) {
      store.set("token", "back");
      await quit();
      expect(store.get("token")).toBe("back");
      store.set("token", `u${at.toString()}`);
      await quit();
    }
    store.set("token", "back");
    await quit();
    expect(store.get("token")).toBe("back");
    expect((await launch()).store.get("token")).toBe("back");
    expect(asides()).toEqual([]);
  });

  it("that can't be decrypted logs once, and is kept beside what a save writes over it", async () => {
    const theirs = encrypted('theirs:{"token":"t0"}');
    fs.writeFileSync(file(), theirs);
    const { quit, store } = await launch();
    for (let read = 0; read < 50; read += 1) {
      expect(store.get("token")).toBeUndefined();
    }
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]?.[0]).toMatch(
      /^Can't read the test store, so its sign-ins read as gone/,
    );
    expect(decryptions.count).toBe(1);
    expect(fs.readFileSync(file(), "utf8")).toBe(theirs);

    store.set("token", "t1");
    await quit();
    store.set("token", "t2");
    await quit();

    expect(store.get("token")).toBe("t2");
    expect(asides()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, asides()[0] ?? ""), "utf8")).toBe(
      theirs,
    );
  });

  it("that decrypts to another shape is kept beside what a save writes over it", async () => {
    const other = encrypted('ours:{"token":{"value":"t0"}}');
    fs.writeFileSync(file(), other);
    const { quit, store } = await launch();
    expect(store.get("token")).toBeUndefined();

    store.set("token", "t1");
    await quit();

    expect(store.get("token")).toBe("t1");
    expect(
      asides().map((name) => fs.readFileSync(path.join(dir, name), "utf8")),
    ).toEqual([other]);
  });

  it("that can't be decrypted or copied is not written over", async () => {
    const theirs = encrypted('theirs:{"token":"t0"}');
    fs.writeFileSync(file(), theirs);
    const { quit, store } = await launch();
    store.set("token", "t1");
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("ENOSPC: no space"), { code: "ENOSPC" });
    });
    await quit();
    expect(fs.readFileSync(file(), "utf8")).toBe(theirs);
  });

  // A launch that cannot reach the keyring reads every sign-in as gone, and
  // the person signs in again or turns a provider off. That save has nothing
  // to encrypt with, and must not take the file a launch with the keyring
  // wrote.
  it("keeps what it holds when a save comes with no keyring", async () => {
    const first = await launch();
    first.store.set("token", "kept");
    await first.quit();
    const before = fs.readFileSync(file(), "utf8");

    encryption.available = false;
    const without = await launch();
    expect(without.store.get("token")).toBeUndefined();
    without.store.set("token", "typed without a keyring");
    await without.quit();
    expect(fs.readFileSync(file(), "utf8")).toBe(before);
    expect(asides()).toEqual([]);

    encryption.available = true;
    expect((await launch()).store.get("token")).toBe("kept");
  });

  it("refuses a save with no keyring, and a removal only where there is something to remove", async () => {
    const at = { dir: () => dir, name: "keys" };
    encryption.available = false;
    const without = await launch();
    expect(() => without.requireSavableKeys(at)).toThrow(/keyring/);
    fs.rmSync(file(), { force: true });
    expect(() =>
      without.requireSavableKeys({ ...at, removes: true }),
    ).not.toThrow();
    fs.writeFileSync(file(), encrypted("ours:{}"));
    expect(() => without.requireSavableKeys({ ...at, removes: true })).toThrow(
      /keyring/,
    );

    encryption.available = true;
    const { requireSavableKeys } = await launch();
    expect(() => requireSavableKeys(at)).not.toThrow();
  });

  it("throws rather than answer empty when a save with no keyring can't read it", async () => {
    encryption.available = false;
    const { keyFileWriter } = await launch();
    fs.writeFileSync(file(), encrypted("ours:{}"));
    const { serialize } = keyFileWriter({ dir: () => dir, log, name: "keys" });
    vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    });

    expect(() => serialize({ token: "typed without a keyring" })).toThrow(
      /EBUSY/,
    );
  });
});

describe("sealedFile", () => {
  it("writes the last text asked for, and a removal wins over a write still being encrypted", async () => {
    const { sealedFile } = await launch();
    const { write } = sealedFile(log);
    const at = path.join(dir, "made", "cookies.json.enc");
    await Promise.all([write(at, "one"), write(at, "two")]);
    expect(fs.readFileSync(at, "utf8")).toBe(encrypted("ours:two"));

    await Promise.all([write(at, "three"), write(at, undefined)]);
    expect(fs.readdirSync(path.dirname(at))).toEqual([]);
  });
});
