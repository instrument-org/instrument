import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, webContents: {} }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn() }),
}));
vi.mock("./watch-host-file", () => ({ liveFileWatches: () => 0 }));

const { describeMemory, parseMacMemory } = await import("./load-note");

it("sums resident memory by process type and names what the system gave", () => {
  expect(
    describeMemory({
      freeKb: 200_400,
      mainFootprintKb: 543_586,
      pressure: 2,
      processes: [
        { residentKb: 377_000, type: "Browser" },
        { residentKb: 92_816, type: "GPU" },
        { residentKb: 92_256, type: "Utility" },
        { residentKb: 30_100, type: "Utility" },
        { residentKb: 685_920, type: "Tab", window: true },
        { residentKb: 210_000, type: "Tab", window: false },
      ],
      swapUsedKb: 11_151_554,
    }),
  ).toBe(
    "mainMB=368 gpuMB=91 renderersMB=875 windowRenderersMB=670 utilityMB=119 mainFootprintMB=531 freeMB=196 swapUsedMB=10890 memoryPressure=2",
  );
});

it("names the workspace's host process apart among the utility processes, with its heap and its event loop's longest hold", () => {
  expect(
    describeMemory({
      freeKb: 200_400,
      host: { eventLoopDelayMaxMs: 812.4, heapUsedBytes: 157_286_400 },
      processes: [
        { residentKb: 377_000, type: "Browser" },
        { host: true, residentKb: 409_600, type: "Utility" },
        { residentKb: 30_720, type: "Utility" },
      ],
      swapUsedKb: 0,
    }),
  ).toBe(
    "mainMB=368 utilityMB=430 hostMB=400 hostHeapMB=150 hostDelayMaxMs=812 freeMB=196 swapUsedMB=0",
  );
});

it("leaves out a reading the platform does not give, and names a type it does not know apart", () => {
  expect(
    describeMemory({
      freeKb: 4_096_000,
      processes: [
        { residentKb: 204_800, type: "Browser" },
        { residentKb: 10_240, type: "Zygote" },
      ],
      swapUsedKb: 0,
    }),
  ).toBe("mainMB=200 otherMB=10 freeMB=4000 swapUsedMB=0");
});

it("reads used swap and the pressure level from sysctl on macOS", () => {
  expect(
    parseMacMemory(
      "total = 11264.00M  used = 10890.19M  free = 373.81M  (encrypted)\n2\n",
    ),
  ).toEqual({ pressure: 2, swapUsedKb: 10890.19 * 1024 });
  expect(parseMacMemory("")).toEqual({
    pressure: undefined,
    swapUsedKb: undefined,
  });
});
