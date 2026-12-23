import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ dir: "", keyring: true }));

// A packaged build's path: safeStorage stands in as a reversible base64 so
// the test reads what was sealed.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("electron", () => ({
  default: {},
  safeStorage: {
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString("utf8");
      if (!text.startsWith("sealed:")) {
        throw new Error("Error while decrypting the ciphertext");
      }
      return text.slice("sealed:".length);
    },
    encryptString: (text: string) => Buffer.from(`sealed:${text}`, "utf8"),
    isEncryptionAvailable: () => state.keyring,
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceKeysDir: () => state.dir,
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

const { keyFiles } = await import("./key-files");

const file = () => path.join(state.dir, "providers.json.enc");
const sealed = (json: string) =>
  Buffer.from(`sealed:${json}`, "utf8").toString("base64");

beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-files-"));
  state.keyring = true;
});

afterEach(() => {
  fs.rmSync(state.dir, { force: true, recursive: true });
});

describe("the key files main seals for the host", () => {
  it("reads what it wrote, sealed in the file an older build reads", async () => {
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

  it("leaves the file as it is without a keyring", async () => {
    fs.writeFileSync(file(), sealed('{"providers":["kept"]}'));
    state.keyring = false;
    expect(await keyFiles.write("providers", '{"providers":[]}')).toEqual({
      saved: false,
    });
    expect(fs.readFileSync(file(), "utf8")).toBe(
      sealed('{"providers":["kept"]}'),
    );
  });

  it("reads a file it can't unseal as unreadable, and keeps a copy before writing over it", async () => {
    fs.writeFileSync(file(), Buffer.from("other keyring").toString("base64"));
    expect(await keyFiles.read("providers")).toEqual({ kind: "unreadable" });

    await keyFiles.write("providers", "{}");
    const aside = fs
      .readdirSync(state.dir)
      .filter((name) => name.startsWith("providers.json.enc.unreadable-"));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(file(), "utf8")).toBe(sealed("{}"));
  });
});
