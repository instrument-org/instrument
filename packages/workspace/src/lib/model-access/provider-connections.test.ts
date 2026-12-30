import { withResolvers } from "radashi";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type KeyFileRead } from "../../types";
import { type ModelAccess } from "./model-access";
import { writesSettled } from "../writes-under-way";
import { KEYS_NOT_WRITTEN } from "./key-store";
import {
  disabledConnectionIds,
  keyConnections,
  loadProviderConnections,
  saveProviderConnections,
  setConnectionEnabled,
} from "./provider-connections";

const KEY = {
  apiKey: "sk-or-1",
  cacheIdentifier: "x",
  id: "key-1",
  type: "openrouter",
};

/** Main's sealing of the providers file, as text kept in memory. */
function sealedFile(saved?: unknown) {
  const file = {
    text: saved === undefined ? undefined : JSON.stringify(saved),
    writes: 0,
  };
  const keyFiles: NonNullable<ModelAccess["keyFiles"]> = {
    canSave: () => Promise.resolve(true),
    read: (): Promise<KeyFileRead> =>
      Promise.resolve(
        file.text === undefined
          ? { kind: "none" }
          : { json: file.text, kind: "read" },
      ),
    write: (_name, json) => {
      file.text = json;
      file.writes += 1;
      return Promise.resolve({ saved: true });
    },
  };
  return { file, keyFiles };
}

const ids = (connections: { id: string }[]) => connections.map(({ id }) => id);

describe("the saved keys and the connections turned off", () => {
  beforeEach(async () => {
    await loadProviderConnections(undefined);
  });

  it("reads a file from before the switch existed with everything on", async () => {
    await loadProviderConnections(sealedFile({ providers: [KEY] }).keyFiles);
    expect([...disabledConnectionIds()]).toEqual([]);
    expect(ids(keyConnections())).toEqual(["key-1"]);
  });

  it("keeps the saved keys when the list of what is off is unreadable", async () => {
    await loadProviderConnections(
      sealedFile({ disabled: "nonsense", providers: [KEY] }).keyFiles,
    );
    expect(ids(keyConnections())).toEqual(["key-1"]);
  });

  it("reads a file it can't unseal as no keys", async () => {
    await loadProviderConnections({
      ...sealedFile().keyFiles,
      read: () => Promise.resolve({ kind: "unreadable" }),
    });
    expect(keyConnections()).toEqual([]);
  });

  it("never writes over a file main couldn't read", async () => {
    const { file, keyFiles } = sealedFile({ providers: [KEY] });
    await loadProviderConnections({
      ...keyFiles,
      read: () => Promise.reject(new Error("EBUSY")),
    });
    expect(keyConnections()).toEqual([]);
    await expect(setConnectionEnabled("key-1", false)).rejects.toThrow();
    expect(file.writes).toBe(0);
  });

  it("reads again a file main couldn't read, and then saves to it", async () => {
    const { file, keyFiles } = sealedFile({ providers: [KEY] });
    let busy = true;
    await loadProviderConnections({
      ...keyFiles,
      read: (name) =>
        busy ? Promise.reject(new Error("EBUSY")) : keyFiles.read(name),
    });
    busy = false;
    expect(keyConnections()).toEqual([]);
    await vi.waitFor(() => {
      expect(ids(keyConnections())).toEqual(["key-1"]);
    });
    await setConnectionEnabled("key-1", false);
    expect(file.writes).toBe(1);
  });

  it("turns a key or an account off and back on, and seals each change", async () => {
    const { file, keyFiles } = sealedFile({ providers: [KEY] });
    await loadProviderConnections(keyFiles);

    await setConnectionEnabled("key-1", false);
    await setConnectionEnabled("acct-1", false);
    expect([...disabledConnectionIds()]).toEqual(["key-1", "acct-1"]);
    await setConnectionEnabled("key-1", true);
    expect([...disabledConnectionIds()]).toEqual(["acct-1"]);
    expect(JSON.parse(file.text ?? "")).toEqual({
      disabled: ["acct-1"],
      providers: [KEY],
    });
    expect(file.writes).toBe(3);
  });

  it("keeps a key whose removal can't be written, now and in the next change", async () => {
    const { file, keyFiles } = sealedFile({ providers: [KEY] });
    let isDiskFull = true;
    await loadProviderConnections({
      ...keyFiles,
      write: (name, json) =>
        isDiskFull
          ? Promise.reject(new Error("ENOSPC"))
          : keyFiles.write(name, json),
    });
    await expect(
      saveProviderConnections(({ disabled }) => ({ disabled, keys: [] })),
    ).rejects.toThrow(KEYS_NOT_WRITTEN);
    expect(ids(keyConnections())).toEqual(["key-1"]);

    isDiskFull = false;
    await setConnectionEnabled("key-1", false);
    expect(JSON.parse(file.text ?? "")).toEqual({
      disabled: ["key-1"],
      providers: [KEY],
    });
  });

  it("has a quit wait for a change being written", async () => {
    const { file, keyFiles } = sealedFile({ providers: [KEY] });
    const sealing = withResolvers<void>();
    await loadProviderConnections({
      ...keyFiles,
      write: async (name, json) => {
        await sealing.promise;
        return keyFiles.write(name, json);
      },
    });
    const turnedOff = setConnectionEnabled("key-1", false);
    const settled = writesSettled().then(() => file.writes);
    sealing.resolve();
    expect(await settled).toBe(1);
    await turnedOff;
  });

  it("writes back what another build saved that this one doesn't read", async () => {
    const fromNewer = { id: "key-2", type: "a-provider-from-a-newer-build" };
    const { file, keyFiles } = sealedFile({
      disabled: [],
      providers: [KEY, fromNewer],
      sortOrder: ["key-2", "key-1"],
    });
    await loadProviderConnections(keyFiles);
    expect(ids(keyConnections())).toEqual(["key-1"]);

    await saveProviderConnections(({ disabled }) => ({ disabled, keys: [] }));
    expect(JSON.parse(file.text ?? "")).toEqual({
      disabled: [],
      providers: [fromNewer],
      sortOrder: ["key-2", "key-1"],
    });
  });
});
