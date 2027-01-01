import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, it } from "vitest";

import { killProcess } from "./kill-process";

it("ends a process that catches SIGTERM, as the speech engine does", async () => {
  const child = spawn(
    process.execPath,
    [
      "-e",
      'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("up")',
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  try {
    await once(child.stdout, "data");
    const ended = once(child, "exit");
    killProcess(child);
    await ended;
  } finally {
    child.kill("SIGKILL");
  }
  expect(child.exitCode ?? child.signalCode).not.toBe(0);
});
