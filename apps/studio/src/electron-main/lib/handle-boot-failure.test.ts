import { APP_NAME } from "@instrument-org/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleBootFailure } from "./handle-boot-failure";

const {
  captureServerException,
  exit,
  firstWindow,
  noteStartupLine,
  openRecoveryWindow,
  showErrorBox,
} = vi.hoisted(() => ({
  captureServerException: vi.fn(),
  exit: vi.fn(),
  firstWindow: { hide: vi.fn(), isDestroyed: () => false },
  noteStartupLine: vi.fn(),
  openRecoveryWindow: vi.fn(),
  showErrorBox: vi.fn(),
}));

vi.mock("./capture-server-exception", () => ({ captureServerException }));
vi.mock("./diagnostics-dir", () => ({ diagnosticsDirOf: () => "/none" }));
vi.mock("./startup-stages", () => ({
  noteStage: vi.fn(),
  noteStartupLine,
  pastLaunches: () => ({
    context: { launchId: "1@now", version: "3.2.0" },
    launches: [],
  }),
}));
vi.mock("../windows/recovery-window", () => ({ openRecoveryWindow }));
vi.mock("electron", () => ({
  app: { exit, on: vi.fn(), whenReady: () => Promise.resolve() },
  BrowserWindow: { getAllWindows: () => [firstWindow] },
  dialog: { showErrorBox },
}));

const FAILURE = new Error("Boot failed during createWorkspaceActor", {
  cause: new Error("db locked"),
});
const DETAIL = "Boot failed during createWorkspaceActor: db locked";

describe("handleBootFailure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records the failure and shows the recovery window over the app's own", async () => {
    openRecoveryWindow.mockResolvedValue({ comeForward: vi.fn() });

    handleBootFailure(FAILURE);

    await vi.waitFor(() => {
      expect(firstWindow.hide).toHaveBeenCalled();
    });
    expect(captureServerException).toHaveBeenCalledWith(FAILURE);
    expect(noteStartupLine).toHaveBeenCalledWith(`failed: ${DETAIL}`);
    expect(openRecoveryWindow).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "stopped-once" }),
    );
    expect(showErrorBox).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("says which step died in an error box, then exits, when the window can't open", async () => {
    openRecoveryWindow.mockRejectedValue(new Error("no window"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    handleBootFailure(FAILURE);

    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });
    expect(showErrorBox).toHaveBeenCalledWith(
      `${APP_NAME} could not start`,
      DETAIL,
    );
    // The box blocks until dismissed, so the person saw it before the exit.
    expect(showErrorBox.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0] ?? 0,
    );
  });
});
