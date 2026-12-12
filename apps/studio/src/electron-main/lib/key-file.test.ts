import Store from "@/electron-main/stores/store";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    decryptString: (buffer: Buffer) => {
      decryptions.count += 1;
      if (!encryption.available) {
        throw new Error("Encryption is not available");
      }
      const text = buffer.toString("utf8");
      if (!text.startsWith("ours:")) {
        throw new Error(
          "Error while decrypting the ciphertext provided to safeStorage.decryptString.",
        );
      }
      return text.slice("ours:".length);
    },
    encryptString: (text: string) => Buffer.from(`ours:${text}`, "utf8"),
    isEncryptionAvailable: () => encryption.available,
  },
}));

const { keyFileDeserializer, keyFileSerializer, requireSavableKeys } =
  await import("./key-file");

type Shape = { token?: string };

describe("an unreadable key file", () => {
  let dir = "";
  const log = { error: vi.fn() };

  const open = () =>
    new Store<Shape>({
      cwd: dir,
      deserialize: keyFileDeserializer<Shape>({
        fallback: () => ({}),
        log,
        lost: "its sign-ins",
        name: "the test store",
        parse: (json) => json as Shape,
      }),
      fileExtension: "json.enc",
      name: "keys",
      serialize: keyFileSerializer({ dir: () => dir, log, name: "keys" }),
    });

  const file = () => path.join(dir, "keys.json.enc");

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-file-"));
    decryptions.count = 0;
    encryption.available = true;
    log.error.mockClear();
  });
  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  it("logs once and stops decrypting it on every read", () => {
    fs.writeFileSync(file(), Buffer.from("theirs:{}").toString("base64"));
    const store = open();

    for (let read = 0; read < 50; read += 1) {
      expect(store.get("token")).toBeUndefined();
    }

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]?.[0]).toMatch(
      /^Can't read the test store, so its sign-ins read as gone/,
    );
    expect(decryptions.count).toBe(1);
  });

  it("is kept beside the file a save writes over it with, which reads back", () => {
    const theirs = Buffer.from('theirs:{"token":"t0"}').toString("base64");
    fs.writeFileSync(file(), theirs);
    const store = open();
    store.get("token");
    expect(fs.readFileSync(file(), "utf8")).toBe(theirs);

    store.set("token", "t1");
    store.set("token", "t2");

    expect(store.get("token")).toBe("t2");
    const asides = fs
      .readdirSync(dir)
      .filter((name) => /^keys\.json\.enc\.unreadable-\d+$/.test(name));
    expect(asides).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, asides[0] ?? ""), "utf8")).toBe(
      theirs,
    );
  });

  it("keeps no copy of a file that decodes", () => {
    open().set("token", "t1");
    open().set("token", "t2");

    expect(fs.readdirSync(dir)).toEqual(["keys.json.enc"]);
  });

  it("is read again once the file changes", () => {
    fs.writeFileSync(file(), Buffer.from("theirs:{}").toString("base64"));
    const store = open();
    store.get("token");

    fs.writeFileSync(
      file(),
      Buffer.from('ours:{"token":"t2"}').toString("base64"),
    );

    expect(store.get("token")).toBe("t2");
  });

  it("reads a file again once encryption becomes available", () => {
    open().set("token", "kept");
    encryption.available = false;
    const store = open();
    expect(store.get("token")).toBeUndefined();
    encryption.available = true;
    expect(store.get("token")).toBe("kept");
  });

  // A launch that cannot reach the keyring reads every sign-in as gone, and
  // the person signs in again or turns a provider off. That save has nothing
  // to encrypt with, and must not take the file a launch with the keyring
  // wrote.
  it("keeps what the file holds when a save comes with no keyring", () => {
    open().set("token", "kept");
    const encrypted = fs.readFileSync(file(), "utf8");
    encryption.available = false;
    const store = open();

    store.set("token", "typed without a keyring");

    expect(fs.readFileSync(file(), "utf8")).toBe(encrypted);
    encryption.available = true;
    expect(store.get("token")).toBe("kept");
  });

  it("refuses a save with no keyring, and a removal only where there is something to remove", () => {
    const at = { dir: () => dir, name: "keys" };
    encryption.available = false;
    expect(() => requireSavableKeys(at)).toThrow(/keyring/);
    expect(() => requireSavableKeys({ ...at, removes: true })).not.toThrow();

    encryption.available = true;
    open().set("token", "kept");
    expect(() => requireSavableKeys(at)).not.toThrow();
    encryption.available = false;
    expect(() => requireSavableKeys({ ...at, removes: true })).toThrow(
      /keyring/,
    );
  });

  it("throws rather than answer empty when a save with no keyring can't read the file", () => {
    open().set("token", "kept");
    encryption.available = false;
    const serialize = keyFileSerializer({
      dir: () => dir,
      log: { error: vi.fn() },
      name: "keys",
    });
    vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    });

    expect(() => serialize({ token: "typed without a keyring" })).toThrow(
      /EBUSY/,
    );
  });

  it("writes an empty file where there is none and no keyring", () => {
    encryption.available = false;

    open().set("token", "typed without a keyring");

    expect(fs.readFileSync(file(), "utf8")).toBe("");
  });
});
