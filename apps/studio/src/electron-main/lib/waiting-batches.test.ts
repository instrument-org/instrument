import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

import { waitingBatches } from "./waiting-batches";

let dir = "";

afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

it("reads an earlier launch's batches before this launch's, passing over a line cut off", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-batches-"));
  const earlier = { client: "window", ops: ["earlier"], seq: 1 };
  fs.writeFileSync(
    path.join(dir, "1000-aaaaaaaa.jsonl"),
    `${JSON.stringify({ at: 1000, batch: earlier })}\n{"at":1001,"batch":{"cli`,
  );
  const waiting = waitingBatches<string>(() => dir);
  const now = { client: "window", ops: ["now"], seq: 1 };
  expect(waiting.hold(now)).toBe(true);

  const { files, held } = await waiting.read();

  expect(held.map(({ batch, isEarlier }) => ({ batch, isEarlier }))).toEqual([
    { batch: earlier, isEarlier: true },
    { batch: now, isEarlier: false },
  ]);
  waiting.remove(files);
  expect(fs.readdirSync(dir)).toEqual([]);
});
