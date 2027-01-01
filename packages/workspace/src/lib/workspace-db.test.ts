import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { openWorkspaceDb } from "./workspace-db";

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-db-"));
});

afterEach(async () => {
  await fs.rm(folder, { force: true, recursive: true });
});

it("opens once another process lets go of the lock", async () => {
  const file = path.join(folder, "workspace.db");
  const holder = spawn(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const database = new DatabaseSync(process.argv[1]);
       database.exec("BEGIN EXCLUSIVE; CREATE TABLE held (id)");
       console.log("held");
       setTimeout(() => { database.exec("COMMIT"); database.close(); }, 100);`,
      file,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const ended = once(holder, "exit");
  await once(holder.stdout, "data");

  const { database } = openWorkspaceDb(file);
  expect(database.prepare("PRAGMA journal_mode").get()).toEqual({
    journal_mode: "wal",
  });
  database.close();
  await ended;
});
