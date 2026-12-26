import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";

import { waitForLanding } from "./wait-for-landing.ts";

let slotsDir: string;
const slot = () => path.join(slotsDir, "land.0");
const log = () => readFileSync(path.join(slotsDir, "log"), "utf8");

function landingBy(pid: number) {
  mkdirSync(slot());
  writeFileSync(path.join(slot(), "pid"), `${pid}\n`);
}

beforeEach(() => {
  slotsDir = mkdtempSync(path.join(tmpdir(), "landing-"));
});

it("waits until the landing lets go of its turn", async () => {
  landingBy(process.pid);
  let done = false;
  const waiting = waitForLanding(slotsDir, { maxWaitMs: 60_000, pollMs: 1 });
  void waiting.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(done).toBe(false);
  rmSync(slot(), { recursive: true });
  await waiting;
  expect(log()).toMatch(/ tests-for-landing took \d+\n$/);
});

it("goes ahead beside a landing that outlasts the wait", async () => {
  landingBy(process.pid);
  await waitForLanding(slotsDir, { maxWaitMs: 5, pollMs: 1 });
  expect(log()).toContain("tests-for-landing gave-up");
});

it("does not wait for a landing that died holding its turn", async () => {
  landingBy(spawnSync(process.execPath, ["-e", ""]).pid);
  await waitForLanding(slotsDir, { maxWaitMs: 60_000, pollMs: 1 });
  expect(() => log()).toThrow("ENOENT");
});
