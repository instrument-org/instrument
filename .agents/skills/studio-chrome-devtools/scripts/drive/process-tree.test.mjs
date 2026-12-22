import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

import { endTree, treeAlive } from "./process-tree.mjs";

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits for `done`, up to a bound far past what ending a process takes. */
async function until(done) {
  for (let tries = 0; tries < 100 && !done(); tries++) {
    await sleep(50);
  }
  return done();
}

// A tree as boot starts one: a detached leader, and a process under it.
test("a forced end takes the whole tree it started, the process under the leader too", async () => {
  const leader = spawn(
    process.execPath,
    [
      "-e",
      [
        'const { spawn } = require("node:child_process");',
        "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
        "console.log(child.pid);",
        "setInterval(() => {}, 1000);",
      ].join("\n"),
    ],
    { detached: true, stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
  );
  const [line] = await once(leader.stdout, "data");
  const childPid = Number(String(line).trim());
  leader.stdout.destroy();
  leader.unref();
  try {
    assert.equal(treeAlive(leader.pid), true);
    assert.equal(isRunning(childPid), true);

    endTree(leader.pid, { force: true });

    assert.equal(await until(() => !treeAlive(leader.pid)), true);
    assert.equal(await until(() => !isRunning(childPid)), true);
  } finally {
    for (const pid of [childPid, leader.pid]) {
      if (isRunning(pid)) {
        process.kill(pid, "SIGKILL");
      }
    }
  }
});
