import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";
import { expect, it, vi } from "vitest";
import { z } from "zod";

import { type KeyFileRead } from "../../types";
import { type ModelAccess } from "./model-access";
import { writesSettled } from "../writes-under-way";
import { keyStore } from "./key-store";

type KeyFiles = NonNullable<ModelAccess["keyFiles"]>;

/** A store over a file main reads and writes as `files` says. */
function storeOver(files: Partial<KeyFiles>) {
  const store = keyStore<{
    accounts: Record<string, { name: string }>;
    tokens: string[];
  }>({
    entries: { accounts: z.object({ name: z.string() }) },
    fallback: () => ({ accounts: {}, tokens: [] }),
    file: "grok-account",
    log: { error: vi.fn() },
    parse: (json) =>
      z
        .object({
          accounts: z
            .record(z.string(), z.object({ name: z.string() }))
            .default({}),
          tokens: z.array(z.string()).default([]),
        })
        .parse(json),
  });
  const written: string[] = [];
  const keyFiles: KeyFiles = {
    canSave: () => Promise.resolve(true),
    read: () => Promise.resolve({ kind: "none" }),
    write: (_name, json) => {
      written.push(json);
      return Promise.resolve({ saved: true });
    },
    ...files,
  };
  return { load: () => store.load(keyFiles), store, written };
}

const readable: KeyFileRead = {
  json: JSON.stringify({ later: 1, tokens: ["one"] }),
  kind: "read",
};

it("reads a file that couldn't be read again at its next use, and never writes over it meanwhile", async () => {
  const busy = new Error("EBUSY");
  const read = vi
    .fn<KeyFiles["read"]>()
    .mockRejectedValueOnce(busy)
    .mockRejectedValueOnce(busy)
    .mockResolvedValue(readable);
  const { load, store, written } = storeOver({ read });
  const heard = vi.fn();
  await load();
  store.onDidAnyChange(heard);

  await expect(store.set("tokens", ["two"])).rejects.toThrow("Couldn’t read");
  expect(store.get("tokens")).toEqual([]);
  await vi.waitFor(() => {
    expect(store.get("tokens")).toEqual(["one"]);
  });

  expect(written).toEqual([]);
  expect(heard).toHaveBeenCalledTimes(1);
  await store.set("tokens", ["one", "two"]);
  expect(written).toEqual([
    JSON.stringify({ later: 1, tokens: ["one", "two"], accounts: {} }),
  ]);
});

it("says a change wasn't saved, and saves the next", async () => {
  const write = vi
    .fn<KeyFiles["write"]>()
    .mockResolvedValueOnce({ saved: false })
    .mockRejectedValueOnce(new Error("ENOSPC"))
    .mockResolvedValue({ saved: true });
  const { load, store } = storeOver({ write });
  await load();

  await expect(store.set("tokens", ["one"])).rejects.toThrow(KEYS_NOT_SAVABLE);
  await expect(store.set("tokens", ["two"])).rejects.toThrow("Couldn’t save");
  await store.set("tokens", ["three"]);

  // What wasn't saved was still answered from memory, and went with the next.
  expect(store.get("tokens")).toEqual(["three"]);
  expect(write).toHaveBeenLastCalledWith(
    "grok-account",
    JSON.stringify({ accounts: {}, tokens: ["three"] }),
  );
});

it("writes a change whose write failed again by itself, until it lands", async () => {
  vi.useFakeTimers();
  try {
    const write = vi
      .fn<KeyFiles["write"]>()
      .mockRejectedValueOnce(new Error("EPERM"))
      .mockRejectedValueOnce(new Error("EPERM"))
      .mockResolvedValue({ saved: true });
    const { load, store } = storeOver({ write });
    await load();
    await expect(store.set("tokens", ["refreshed"])).rejects.toThrow(
      "Couldn’t save",
    );

    await vi.advanceTimersByTimeAsync(60_000);
    expect(write).toHaveBeenCalledTimes(3);
    expect(write).toHaveBeenLastCalledWith(
      "grok-account",
      JSON.stringify({ accounts: {}, tokens: ["refreshed"] }),
    );
  } finally {
    vi.useRealTimers();
  }
});

it("has the quit write a change whose write failed", async () => {
  const write = vi
    .fn<KeyFiles["write"]>()
    .mockRejectedValueOnce(new Error("EPERM"))
    .mockResolvedValue({ saved: true });
  const { load, store } = storeOver({ write });
  await load();
  await expect(store.set("tokens", ["refreshed"])).rejects.toThrow(
    "Couldn’t save",
  );

  await writesSettled();
  expect(write).toHaveBeenCalledTimes(2);
  // It landed, so nothing is left to write.
  await writesSettled();
  expect(write).toHaveBeenCalledTimes(2);
});

it("saves over a file that can't be unsealed", async () => {
  const { load, store, written } = storeOver({
    read: () => Promise.resolve({ kind: "unreadable" }),
  });
  await load();

  await store.requireSavable();
  await store.set("tokens", ["one"]);

  expect(written).toEqual([JSON.stringify({ accounts: {}, tokens: ["one"] })]);
});

it("refuses a sign-in before it starts where what it brings couldn't be saved", async () => {
  const noKeyring = storeOver({ canSave: () => Promise.resolve(false) });
  await noKeyring.load();
  await expect(noKeyring.store.requireSavable()).rejects.toThrow(
    KEYS_NOT_SAVABLE,
  );

  const read = vi
    .fn<KeyFiles["read"]>()
    .mockRejectedValueOnce(new Error("EBUSY"))
    .mockRejectedValueOnce(new Error("EBUSY"))
    .mockResolvedValue(readable);
  const busy = storeOver({ read });
  await busy.load();
  await expect(busy.store.requireSavable()).rejects.toThrow("Couldn’t read");
  await busy.store.requireSavable();
  expect(busy.store.get("tokens")).toEqual(["one"]);
});

const twoAccounts: KeyFileRead = {
  json: JSON.stringify({
    accounts: { newer: { title: "Newer" }, one: { name: "One" } },
  }),
  kind: "read",
};

it("keeps an entry it can't read when another changes, until it is set or removed itself", async () => {
  const { load, store, written } = storeOver({
    read: () => Promise.resolve(twoAccounts),
  });
  const accounts = () =>
    (JSON.parse(written.at(-1) ?? "{}") as { accounts: object }).accounts;
  await load();
  expect(store.get("accounts")).toEqual({ one: { name: "One" } });

  await store.set("accounts", { two: { name: "Two" } });
  expect(accounts()).toEqual({
    newer: { title: "Newer" },
    two: { name: "Two" },
  });

  await store.remove("accounts", (name) => name === "newer");
  expect(accounts()).toEqual({ two: { name: "Two" } });

  await load();
  await store.set("accounts", { newer: { name: "Ours" } });
  await store.set("accounts", {});
  expect(accounts()).toEqual({});
});

it("has an entry back when its removal wasn't saved, and writes nothing where there is none", async () => {
  const write = vi
    .fn<KeyFiles["write"]>()
    .mockResolvedValueOnce({ saved: false })
    .mockResolvedValue({ saved: true });
  const { load, store } = storeOver({
    read: () => Promise.resolve(twoAccounts),
    write,
  });
  await load();
  await store.remove("accounts", (name) => name === "other");
  expect(write).not.toHaveBeenCalled();

  await expect(store.remove("accounts", () => true)).rejects.toThrow(
    KEYS_NOT_SAVABLE,
  );
  expect(store.get("accounts")).toEqual({ one: { name: "One" } });
  await store.set("tokens", ["one"]);
  expect(JSON.parse(write.mock.lastCall?.[1] ?? "{}")).toEqual({
    accounts: { newer: { title: "Newer" }, one: { name: "One" } },
    tokens: ["one"],
  });
});

it("keeps an entry whose removal wasn't saved on disk through a change made meanwhile", async () => {
  let refuse: (error: Error) => void = () => undefined;
  const written: string[] = [];
  const write = vi
    .fn<KeyFiles["write"]>()
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject;
        }),
    )
    .mockImplementation((_name, json) => {
      written.push(json);
      return Promise.resolve({ saved: true });
    });
  const { load, store } = storeOver({
    read: () =>
      Promise.resolve({
        json: JSON.stringify({ accounts: { a: { name: "A" } } }),
        kind: "read",
      }),
    write,
  });
  await load();

  const removing = store.remove("accounts", (name) => name === "a");
  await vi.waitFor(() => {
    expect(write).toHaveBeenCalledTimes(1);
  });
  const setting = store.set("tokens", ["refreshed"]);
  refuse(new Error("EPERM"));
  await expect(removing).rejects.toThrow("Couldn’t save");
  await setting;
  await writesSettled();

  expect(JSON.parse(written.at(-1) ?? "")).toEqual({
    accounts: { a: { name: "A" } },
    tokens: ["refreshed"],
  });
});

it("neither removes nor lists the entries of a file sealed with a keyring that isn't there now", async () => {
  const { load, store } = storeOver({
    canSave: () => Promise.resolve(false),
    read: () => Promise.resolve({ kind: "unreadable" }),
  });
  await load();
  await expect(store.remove("accounts", () => true)).rejects.toThrow(
    KEYS_NOT_SAVABLE,
  );
  await expect(store.names("accounts")).rejects.toThrow(KEYS_NOT_SAVABLE);
});

it("fails a read of a file that still can't be read, and answers it once it can", async () => {
  const read = vi
    .fn<KeyFiles["read"]>()
    .mockRejectedValueOnce(new Error("EBUSY"))
    .mockRejectedValueOnce(new Error("EBUSY"))
    .mockResolvedValue(readable);
  const { load, store } = storeOver({ read });
  await load();
  await expect(store.read("tokens")).rejects.toThrow("Couldn’t read");
  await expect(store.read("tokens")).resolves.toEqual(["one"]);
});
