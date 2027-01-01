import type { ReadingEvent } from "@/shared/listen";

import { act, render } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { toast, read } = vi.hoisted(() => ({
  read: vi.fn<() => AsyncGenerator<ReadingEvent>>(),
  toast: { dismiss: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/client/lib/toast", () => ({ toast }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    listen: { read: { call: () => Promise.resolve(read()) } },
  }),
}));

const { isSampleDownloadingAtom, playSample, sampledVoiceAtom, stopSample } =
  await import("./player");
const { VoiceDownloadToast } = await import("./voice-download-toast");

const store = getDefaultStore();
const downloading = (transferred: number): ReadingEvent => ({
  download: { progress: { total: 65e6, transferred }, waiting: false },
  type: "downloading",
});
/** Tells the sample its next event. */
let tell: (event: ReadingEvent) => Promise<void>;

beforeEach(() => {
  vi.useFakeTimers();
  for (const method of ["load", "pause", "play"] as const) {
    vi.spyOn(HTMLMediaElement.prototype, method).mockReturnValue(
      // `as`: only play gives a promise, and nothing waits for it here.
      Promise.resolve() as never,
    );
  }
  const events: ReadingEvent[] = [];
  let wake = () => {};
  read.mockImplementation(async function* () {
    for (;;) {
      const event = events.shift();
      if (event) {
        yield event;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  });
  tell = (event) =>
    act(async () => {
      events.push(event);
      wake();
      await vi.advanceTimersByTimeAsync(0);
    });
  render(<VoiceDownloadToast />);
});
afterEach(() => {
  stopSample();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("shows a download that lasts, until the voice is here", async () => {
  playSample("zoey", "Hello");
  await tell(downloading(0));
  expect(store.get(isSampleDownloadingAtom)).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(toast.loading).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(200));
  await tell(downloading(13e6));
  expect(toast.loading.mock.lastCall).toMatchObject([
    "Downloading the voice",
    { line: "13 of 65 MB", progress: 20 },
  ]);

  toast.dismiss.mockClear();
  await tell({ id: "reading", type: "begun" });
  expect(store.get(isSampleDownloadingAtom)).toBe(false);
  expect(store.get(sampledVoiceAtom)).toBe("zoey");
  expect(toast.dismiss).toHaveBeenCalledWith("voice-download");
});

it("says only that it failed where it fails at once", async () => {
  playSample("zoey", "Hello");
  await tell(downloading(0));
  await tell({ needsMb: undefined, type: "notDownloaded" });
  await act(() => vi.advanceTimersByTimeAsync(600));
  expect(store.get(sampledVoiceAtom)).toBeUndefined();
  expect(toast.loading).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledOnce();
});
