import { beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => vi.fn());
const checkDisks = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureFor: () => capture,
  captureServerException: vi.fn(),
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => "machine-dir",
}));
vi.mock("@/electron-main/lib/notices", () => ({ checkDisks }));
vi.mock("@/electron-main/lib/report-unseen-error", () => ({
  reportUnseenError: vi.fn(),
}));

const { telemetryService } = await import("./telemetry");

const diskFull = () =>
  new Error("Not saved", {
    cause: Object.assign(new Error("ENOSPC: no space left on device, write"), {
      code: "ENOSPC",
    }),
  });

describe("telemetryService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("checks the disk a chat's records are on when a reply finds no room to save", () => {
    const error = diskFull();
    telemetryService().captureException(error, { area: "llm-request" });

    expect(capture).toHaveBeenCalledWith(error, { area: "llm-request" });
    expect(checkDisks).toHaveBeenCalledWith({ saveFailedIn: "machine-dir" });
  });

  it.each([
    ["another failure of a reply", new Error("Overloaded"), "llm-request"],
    ["a full disk anywhere else", diskFull(), "workspace"],
  ])("leaves the disks alone for %s", (_name, error, area) => {
    telemetryService().captureException(error, { area });

    expect(checkDisks).not.toHaveBeenCalled();
  });
});
