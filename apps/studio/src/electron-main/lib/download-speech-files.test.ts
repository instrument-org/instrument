import ms from "ms";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  getAll: vi.fn<(voice: string) => Promise<void>>(),
  network: "online",
  removed: vi.fn(() => Promise.resolve()),
}));

vi.mock("./electron-logger", () => ({ logger: { warn: vi.fn() } }));
vi.mock("./network-status", () => ({
  getNetworkStatus: () => state.network,
}));
vi.mock("./runtime-dir", () => ({ getRuntimeDir: () => "/runtime" }));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ get: () => "harper" }),
}));
vi.mock("@instrument-org/workspace/speech-download", () => ({
  removeOtherSpeechVersions: state.removed,
  speechDownload: () => ({ getAll: state.getAll }),
}));

const { downloadSpeechFiles } = await import("./download-speech-files");

beforeEach(() => {
  vi.useFakeTimers();
  state.getAll.mockReset();
  state.removed.mockClear();
  state.network = "online";
});
afterEach(() => {
  vi.useRealTimers();
});

it("waits a minute, then for a connection, then longer after each failure", async () => {
  state.getAll.mockRejectedValue(new Error("no answer"));
  const done = downloadSpeechFiles();
  await vi.advanceTimersByTimeAsync(ms("59 seconds"));
  state.network = "offline";
  await vi.advanceTimersByTimeAsync(ms("5 minutes"));
  expect(state.getAll).not.toHaveBeenCalled();

  state.network = "online";
  await vi.advanceTimersByTimeAsync(ms("1 minute"));
  expect(state.getAll.mock.calls).toEqual([["harper"]]);
  await vi.advanceTimersByTimeAsync(ms("10 minutes"));
  expect(state.getAll).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(ms("10 minutes"));
  expect(state.getAll).toHaveBeenCalledTimes(2);
  // The files the app was using stay until these are here.
  expect(state.removed).not.toHaveBeenCalled();

  state.getAll.mockResolvedValue();
  await vi.advanceTimersByTimeAsync(ms("10 minutes"));
  await done;
  expect(state.removed).toHaveBeenCalledOnce();
});
