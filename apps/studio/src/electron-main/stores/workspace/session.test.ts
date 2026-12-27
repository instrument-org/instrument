import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = vi.hoisted(() => ({ value: "" }));

// A packaged build's path: safeStorage stands in as a reversible base64 so the
// test reads what the store wrote.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("electron", () => ({
  default: {},
  safeStorage: {
    decryptStringAsync: (buffer: Buffer) =>
      Promise.resolve({
        result: buffer.toString("utf8"),
        shouldReEncrypt: false,
      }),
    encryptStringAsync: (text: string) =>
      Promise.resolve(Buffer.from(text, "utf8")),
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceKeysDir: () => dir.value,
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn() },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.stubEnv("MAIN_VITE_APP_API_BASE_URL", "https://api.example/");

function writeEncrypted(value: unknown) {
  fs.writeFileSync(
    path.join(dir.value, "session.json.enc"),
    Buffer.from(JSON.stringify(value), "utf8").toString("base64"),
  );
}

function readEncrypted(): unknown {
  return JSON.parse(
    Buffer.from(
      fs.readFileSync(path.join(dir.value, "session.json.enc"), "utf8"),
      "base64",
    ).toString("utf8"),
  );
}

/** The session store's module, as a launch past its keyring loads it. */
async function load() {
  const { openKeyring } = await import("@/electron-main/lib/key-file");
  const { rememberStoreReads } = await import("@/electron-main/stores/store");
  await openKeyring([path.join(dir.value, "session.json.enc")]);
  rememberStoreReads(() => true);
  return import("./session");
}

/** What is on disk once every write is. */
async function saved() {
  const { flushStoreWrites } = await import("@/electron-main/stores/store");
  await new Promise(setImmediate);
  flushStoreWrites();
  return readEncrypted();
}

/** A sign-in or sign-out as it is kept, whenever it was. */
const changedTo = (to: "signed-in" | "signed-out") => ({
  at: expect.any(Number) as number,
  to,
});

beforeEach(() => {
  dir.value = fs.mkdtempSync(path.join(os.tmpdir(), "session-store-"));
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(dir.value, { force: true, recursive: true });
});

describe("session store", () => {
  it("drops keys it does not know from the file when it opens", async () => {
    writeEncrypted({
      apiBearerTokens: { "https://api.example": "bearer" },
      providerAccessToken: "google-access",
      providerRefreshToken: "google-refresh",
    });
    const { getSessionStore } = await load();

    expect(getSessionStore().store).toEqual({
      apiBearerTokens: { "https://api.example": "bearer" },
    });
    expect(await saved()).toEqual({
      apiBearerTokens: { "https://api.example": "bearer" },
    });
  });

  it("keeps the old keys out of later writes", async () => {
    writeEncrypted({ apiBearerTokens: {}, providerIdToken: "id" });
    const { getSessionStore, setSessionToken } = await load();
    getSessionStore();

    setSessionToken("https://api.example", "next");

    expect(await saved()).toEqual({
      apiBearerTokens: { "https://api.example": "next" },
      signInChange: changedTo("signed-in"),
    });
  });

  it("moves an earlier build's one token under the build's own server", async () => {
    writeEncrypted({ apiBearerToken: "bearer" });
    const { getSessionStore, getSessionToken } = await load();

    expect(getSessionToken("https://api.example")).toBe("bearer");
    expect(getSessionStore().store).toEqual({
      apiBearerTokens: { "https://api.example": "bearer" },
    });
    expect(await saved()).toEqual({
      apiBearerTokens: { "https://api.example": "bearer" },
    });
  });

  it("keeps a token already kept for the build's server over an earlier build's", async () => {
    writeEncrypted({
      apiBearerToken: "older",
      apiBearerTokens: { "https://api.example": "newer" },
    });
    const { getSessionToken } = await load();

    expect(getSessionToken("https://api.example")).toBe("newer");
  });

  it("keeps each server's sign-in apart", async () => {
    const { forgetSessionToken, getSessionToken, setSessionToken } =
      await load();

    setSessionToken("https://api.example", "production");
    setSessionToken("https://staging.example", "staging");
    forgetSessionToken("https://api.example");

    expect(getSessionToken("https://api.example")).toBeUndefined();
    expect(getSessionToken("https://staging.example")).toBe("staging");
    expect(await saved()).toEqual({
      apiBearerTokens: { "https://staging.example": "staging" },
      signInChange: changedTo("signed-out"),
    });
  });

  it("names the last sign-in or sign-out, in later launches too, which a sign-in read from the file is not", async () => {
    writeEncrypted({ apiBearerTokens: { "https://api.example": "kept" } });
    const {
      forgetSessionToken,
      getSessionToken,
      lastSignInChange,
      setSessionToken,
    } = await load();

    expect(getSessionToken("https://api.example")).toBe("kept");
    expect(lastSignInChange()).toBeUndefined();
    forgetSessionToken("https://api.example");
    expect(lastSignInChange()?.to).toBe("signed-out");
    setSessionToken("https://api.example", "next");
    const last = lastSignInChange();
    expect(last).toEqual(changedTo("signed-in"));

    await saved();
    vi.resetModules();
    expect((await load()).lastSignInChange()).toEqual(last);
  });

  it("keeps the sign-ins of a file whose last sign-in or sign-out it can't read", async () => {
    writeEncrypted({
      apiBearerTokens: { "https://api.example": "kept" },
      signInChange: { at: 1000, to: "elsewhere" },
    });
    const { getSessionToken, lastSignInChange } = await load();

    expect(getSessionToken("https://api.example")).toBe("kept");
    expect(lastSignInChange()).toBeUndefined();
  });

  it("copies a sign-in on the earlier domain to the same server's origin now", async () => {
    writeEncrypted({
      apiBearerTokens: {
        "https://api.tryinstrument.com": "production",
        "https://staging.api.instrument.work": "staging-now",
        "https://staging.api.tryinstrument.com": "staging-before",
      },
    });
    const { getSessionToken } = await load();

    expect(getSessionToken("https://api.instrument.work")).toBe("production");
    expect(getSessionToken("https://staging.api.instrument.work")).toBe(
      "staging-now",
    );
    expect(await saved()).toEqual({
      apiBearerTokens: {
        "https://api.instrument.work": "production",
        "https://api.tryinstrument.com": "production",
        "https://staging.api.instrument.work": "staging-now",
        "https://staging.api.tryinstrument.com": "staging-before",
      },
    });
  });

  it("forgets the earlier domain's copy with the sign-in", async () => {
    writeEncrypted({
      apiBearerTokens: { "https://api.tryinstrument.com": "production" },
    });
    const { forgetSessionToken, getSessionToken } = await load();

    forgetSessionToken("https://api.instrument.work");

    expect(getSessionToken("https://api.instrument.work")).toBeUndefined();
    expect(await saved()).toEqual({
      apiBearerTokens: {},
      signInChange: changedTo("signed-out"),
    });
  });

  it("reads another workspace's bearer tokens without opening its store", async () => {
    writeEncrypted({
      apiBearerToken: "elsewhere",
      apiBearerTokens: { "https://staging.example": "staging" },
    });
    const { readBearerTokensIn } = await load();

    expect(await readBearerTokensIn(dir.value)).toEqual({
      "https://api.example": "elsewhere",
      "https://staging.example": "staging",
    });
    expect(await readBearerTokensIn(path.join(dir.value, "missing"))).toEqual(
      {},
    );
  });
});
