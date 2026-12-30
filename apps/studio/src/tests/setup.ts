import { config } from "dotenv";
import { afterEach, expect, vi } from "vitest";

import { hostLoopsSeen } from "@/electron-main/lib/host-loops-seen";

config({ path: ".env.test" });

// A worker in the forks pool outlives its run when the run is killed (a hook's
// deadline, a shell timeout, Ctrl-C), and one in a test that never settles
// stays forever. It exits once the channel to the run closes, listening once
// however many test files it runs.
const exitsWithRun = Symbol.for("instrument.exitsWithRun");
if (!Reflect.has(process, exitsWithRun)) {
  Reflect.set(process, exitsWithRun, true);
  process.once("disconnect", () => process.exit(1));
}

vi.mock("electron");

// The window's client for main alone is a part of its one client, so a test
// that stands in for `rpcClient` stands in for it too.
vi.mock("@/client/rpc/main-client", async () => ({
  mainClient: (await import("@/client/rpc/client")).rpcClient,
}));

// Main asking the workspace's host process while it answers it fails the
// test it happens in, whoever caught what `refuseHostLoop` threw.
afterEach(() => {
  expect(hostLoopsSeen.splice(0)).toEqual([]);
});
