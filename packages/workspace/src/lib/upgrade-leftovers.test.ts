import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { removeOldTaskRecords } from "./upgrade-leftovers";

const dir = withTempDir("upgrade-leftovers");
const taskRecords = () => path.join(dir.path, "chat-task-records");
const weeks = (count: number) => count * 7 * 24 * 60 * 60 * 1000;

function write(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
}

it("removes the task records set aside once they are four weeks old, and nothing beside them", async () => {
  write(path.join(taskRecords(), "chat_a", "t1", "task.db"));
  const beside = path.join(dir.path, "task-records", "chat_c", "task.db");
  write(beside);

  await removeOldTaskRecords(dir.path, Date.now() + weeks(3));
  expect(fs.existsSync(taskRecords())).toBe(true);

  await removeOldTaskRecords(dir.path, Date.now() + weeks(5));
  expect(fs.existsSync(taskRecords())).toBe(false);
  expect(fs.existsSync(beside)).toBe(true);
});
