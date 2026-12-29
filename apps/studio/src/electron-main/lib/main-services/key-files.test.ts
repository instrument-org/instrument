import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ dir: "", hasKeyring: true }));

// A packaged build's path: safeStorage stands in as a reversible base64 so
// the test reads what was sealed.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("electron", () => ({
  default: {},
  safeStorage: {
    decryptStringAsync: (buffer: Buffer) => {
      const text = buffer.toString("utf8");
      return text.startsWith("sealed:")
        ? Promise.resolve({
            result: text.slice("sealed:".length),
            shouldReEncrypt: false,
          })
        : Promise.reject(new Error("Error while decrypting the ciphertext"));
    },
    encryptStringAsync: (text: string) =>
      state.hasKeyring
        ? Promise.resolve(Buffer.from(`sealed:${text}`, "utf8"))
        : Promise.reject(new Error("Encryption is not available")),
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceKeysDir: () => state.dir,
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

/** The key files as a launch opens them, its keyring opened first. */
async function launch() {
  vi.resetModules();
  const { openKeyring } = await import("../key-file");
  await openKeyring();
  return (await import("./key-files")).keyFiles;
}

const file = () => path.join(state.dir, "providers.json.enc");
const sealed = (json: string) =>
  Buffer.from(`sealed:${json}`, "utf8").toString("base64");

beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-files-"));
  state.hasKeyring = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(state.dir, { force: true, recursive: true });
});

describe("the key files main seals for the host", () => {
  it("reads what it wrote, sealed in the file an older build reads", async () => {
    const keyFiles = await launch();
    expect(await keyFiles.read("providers")).toEqual({ kind: "none" });
    expect(await keyFiles.write("providers", '{"providers":[]}')).toEqual({
      saved: true,
    });
    expect(fs.readFileSync(file(), "utf8")).toBe(sealed('{"providers":[]}'));
    expect(await keyFiles.read("providers")).toEqual({
      json: '{"providers":[]}',
      kind: "read",
    });
  });

  it("saves over a file another program held for a moment", async () => {
    const keyFiles = await launch();
    fs.writeFileSync(file(), sealed('{"token":"spent"}'));
    const rename = vi
      .spyOn(fs.promises, "rename")
      .mockRejectedValueOnce(
        Object.assign(new Error("held"), { code: "EPERM" }),
      );

    await keyFiles.write("providers", '{"token":"new"}');
    expect(rename).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(file(), "utf8")).toBe(sealed('{"token":"new"}'));
  });

  it("leaves no sealed copy behind a save that failed", async () => {
    const keyFiles = await launch();
    vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(
      Object.assign(new Error("full"), { code: "ENOSPC" }),
    );

    await expect(keyFiles.write("providers", "{}")).rejects.toThrow("full");
    expect(fs.readdirSync(state.dir)).toEqual([]);
  });

  it("leaves the file as it is without a keyring", async () => {
    fs.writeFileSync(file(), sealed('{"providers":["kept"]}'));
    state.hasKeyring = false;
    const keyFiles = await launch();
    expect(await keyFiles.canSave()).toBe(false);
    expect(await keyFiles.write("providers", '{"providers":[]}')).toEqual({
      saved: false,
    });
    expect(fs.readFileSync(file(), "utf8")).toBe(
      sealed('{"providers":["kept"]}'),
    );
  });

  it("reads a file it can't unseal as unreadable, and keeps a copy before writing over it", async () => {
    const keyFiles = await launch();
    fs.writeFileSync(file(), Buffer.from("other keyring").toString("base64"));
    expect(await keyFiles.read("providers")).toEqual({ kind: "unreadable" });

    await keyFiles.write("providers", "{}");
    // Its own text is read, so nothing more is kept.
    await keyFiles.write("providers", "{}");
    const aside = fs
      .readdirSync(state.dir)
      .filter((name) => name.startsWith("providers.json.enc.unreadable-"));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(file(), "utf8")).toBe(sealed("{}"));
  });

  it("saves one file twice at once, the later save winning", async () => {
    const keyFiles = await launch();
    await Promise.all([
      keyFiles.write("providers", '{"providers":["first"]}'),
      keyFiles.write("providers", '{"providers":["second"]}'),
    ]);
    expect(await keyFiles.read("providers")).toEqual({
      json: '{"providers":["second"]}',
      kind: "read",
    });
    expect(fs.readdirSync(state.dir)).toEqual([path.basename(file())]);
  });

  it("saves again after a save that failed", async () => {
    const keyFiles = await launch();
    // A folder where the file goes: reading it fails, so nothing is written.
    fs.mkdirSync(file());
    await expect(keyFiles.write("providers", "{}")).rejects.toThrow();
    fs.rmdirSync(file());
    expect(await keyFiles.write("providers", "{}")).toEqual({ saved: true });
  });

  it("reads after a new launch what the last one saved", async () => {
    const before = await launch();
    await Promise.all([
      before.write("providers", '{"providers":["kept"]}'),
      before.write("grok-account", '{"account":"kept"}'),
    ]);
    const after = await launch();
    expect(await after.read("providers")).toEqual({
      json: '{"providers":["kept"]}',
      kind: "read",
    });
    expect(await after.read("grok-account")).toEqual({
      json: '{"account":"kept"}',
      kind: "read",
    });
  });
});
