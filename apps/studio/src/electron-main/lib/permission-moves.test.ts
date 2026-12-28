import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const machine = vi.hoisted(() => ({ dir: "" }));
const movePermissionPaths = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => machine.dir,
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({ internal: { settings: { movePermissionPaths } } }),
  isWorkspaceNotStarted: () => true,
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./electron-logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

const { followInPermissions, PERMISSIONS_WAIT_MS } =
  await import("./permission-moves");

const MOVES = [{ from: "/home/Taxes", to: "/home/Old taxes" }];

/** The moves the next start of the workspace follows. */
function noted(): unknown {
  const file = path.join(
    machine.dir,
    WORKSPACE_MACHINE_ENTRIES.storedPathMoves,
  );
  return fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as { moves: unknown }).moves
    : [];
}

beforeEach(() => {
  machine.dir = fs.mkdtempSync(path.join(tmpdir(), "permission-moves-"));
  movePermissionPaths.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(machine.dir, { force: true, recursive: true });
});

it("settles once the host has written them, with nothing left to follow", async () => {
  let answer = () => {};
  movePermissionPaths.mockReturnValue(
    new Promise<void>((resolve) => {
      answer = resolve;
    }),
  );
  let settled = false;
  const following = followInPermissions(MOVES).then(() => {
    settled = true;
  });

  expect(noted()).toEqual(MOVES);
  await new Promise((resolve) => setImmediate(resolve));
  expect(settled).toBe(false);

  answer();
  await following;
  expect(noted()).toEqual([]);
});

it("leaves the move noted where no host answers", async () => {
  movePermissionPaths.mockRejectedValue(new Error("not started"));

  await followInPermissions(MOVES);

  expect(noted()).toEqual(MOVES);
});

it("answers without a host that is held, whose late answer still counts", async () => {
  vi.useFakeTimers();
  let answer = () => {};
  movePermissionPaths.mockReturnValue(
    new Promise<void>((resolve) => {
      answer = resolve;
    }),
  );

  const following = followInPermissions(MOVES);
  await vi.advanceTimersByTimeAsync(PERMISSIONS_WAIT_MS);
  await following;
  expect(noted()).toEqual(MOVES);

  answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(noted()).toEqual([]);
});
