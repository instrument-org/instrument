import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";
import { expect, it, vi } from "vitest";

import { type KeyFileRead, type WorkspaceConfig } from "../../types";
import { keyStore } from "./key-store";

type KeyFiles = NonNullable<WorkspaceConfig["keyFiles"]>;

/** A store over a file main reads and writes as `files` says. */
function storeOver(files: Partial<KeyFiles>) {
  const store = keyStore<{ tokens: string[] }>({
    fallback: () => ({ tokens: [] }),
    file: "grok-account",
    log: { error: vi.fn() },
    parse: (json) => json as { tokens: string[] },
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
    JSON.stringify({ later: 1, tokens: ["one", "two"] }),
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
    JSON.stringify({ tokens: ["three"] }),
  );
});

it("saves over a file that can't be unsealed", async () => {
  const { load, store, written } = storeOver({
    read: () => Promise.resolve({ kind: "unreadable" }),
  });
  await load();

  await store.requireSavable();
  await store.set("tokens", ["one"]);

  expect(written).toEqual([JSON.stringify({ tokens: ["one"] })]);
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
