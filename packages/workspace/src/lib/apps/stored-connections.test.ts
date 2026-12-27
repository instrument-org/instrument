import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { localRecordsLayout } from "../local-records/local-layout";
import { workspaceMachineDir } from "../workspace-machine-dir";
import { writesSettled } from "../writes-under-way";
import { type AppConnection } from "./connection";
import {
  appsWithConnection,
  connectedAccountsIn,
  setAsideDamagedConnections,
  storedConnections,
} from "./stored-connections";

const keysDir = () => path.join(workspaceMachineDir(), "keys");
const file = () => path.join(keysDir(), "app-connections.json");

const CONNECTED: AppConnection = { status: "connected", updatedAt: 1 };

beforeEach(async () => {
  await fs.mkdir(keysDir(), { recursive: true });
});

afterEach(async () => {
  await fs.rm(keysDir(), { force: true, recursive: true });
});

const write = (connections: Record<string, unknown>) =>
  fs.writeFile(file(), JSON.stringify({ connections }));

const read = async (): Promise<unknown> =>
  JSON.parse(await fs.readFile(file(), "utf8"));

it("keeps both of two apps that connect at once", async () => {
  await Promise.all([
    storedConnections.change("mail", () => CONNECTED),
    storedConnections.change("notes", () => CONNECTED),
  ]);

  expect(await read()).toEqual({
    connections: { mail: CONNECTED, notes: CONNECTED },
  });
});

it("makes two changes of one app one after the other", async () => {
  await storedConnections.change("mail", () => CONNECTED);

  await Promise.all([
    storedConnections.change("mail", (current) => ({
      ...(current ?? CONNECTED),
      account: "sam@example.com",
    })),
    storedConnections.change("mail", (current) => ({
      ...(current ?? CONNECTED),
      toolCount: 2,
    })),
  ]);

  expect(await storedConnections.get("mail")).toEqual({
    ...CONNECTED,
    account: "sam@example.com",
    toolCount: 2,
  });
});

it("keeps what a later build wrote until its app is disconnected", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  const unread = { status: "paused", updatedAt: 1 };
  await write({
    mail: { ...CONNECTED, error: "old", later: 1 },
    notes: unread,
  });
  expect(await storedConnections.list()).toEqual({
    mail: { ...CONNECTED, error: "old" },
  });

  await storedConnections.change("tasks", () => CONNECTED);
  await storedConnections.change("mail", () => ({
    ...CONNECTED,
    error: undefined,
  }));
  expect(await read()).toEqual({
    connections: {
      mail: { ...CONNECTED, later: 1 },
      notes: unread,
      tasks: CONNECTED,
    },
  });
  // So removing the app on another computer clears it here too.
  expect(await appsWithConnection()).toContain("notes");

  await storedConnections.remove("notes");
  expect(await appsWithConnection()).toEqual(["mail", "tasks"]);
});

it("is on disk once the writes a quit waits for have ended", async () => {
  void storedConnections.change("mail", () => CONNECTED);
  await writesSettled();
  expect(await read()).toEqual({ connections: { mail: CONNECTED } });
});

it("fails, and writes nothing, where the file can't be read", async () => {
  // A folder in its place, which no read gets past.
  await fs.mkdir(file());

  await expect(storedConnections.list()).rejects.toThrow("couldn't be read");
  await expect(
    storedConnections.change("mail", () => CONNECTED),
  ).rejects.toThrow("Refusing to overwrite");
  await setAsideDamagedConnections(workspaceMachineDir());

  expect(await fs.readdir(keysDir())).toEqual(["app-connections.json"]);
});

it("sets aside a file a power cut left with no JSON in it, so apps can be connected again", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  await fs.writeFile(file(), "\0\0\0");

  await setAsideDamagedConnections(workspaceMachineDir());

  await storedConnections.change("mail", () => CONNECTED);
  expect(await read()).toEqual({ connections: { mail: CONNECTED } });
  expect(await fs.readdir(keysDir())).toEqual([
    "app-connections.json",
    expect.stringMatching(/^app-connections\.json\.unreadable-\d+$/),
  ]);
});

it("reads the accounts of every computer's apps from the files alone, past a line cut short", async () => {
  await write({ mail: { ...CONNECTED, account: "sam@example.com" } });
  const { devicesDir } = localRecordsLayout(workspaceMachineDir());
  const other = path.join(devicesDir, "dev_7Q2M4K9X");
  await fs.mkdir(other, { recursive: true });
  await fs.writeFile(
    path.join(other, "apps.jsonl"),
    [
      JSON.stringify({ value: { setup: { account: "Garden Club" } } }),
      JSON.stringify({ value: { account: "sam@garden.example" } }),
      '{"value":{"account":"half',
    ].join("\n"),
  );

  expect(await connectedAccountsIn(workspaceMachineDir())).toEqual([
    "sam@example.com",
    "Garden Club",
    "sam@garden.example",
  ]);

  await fs.rm(other, { force: true, recursive: true });
});
