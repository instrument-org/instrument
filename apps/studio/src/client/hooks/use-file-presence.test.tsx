import {
  CLOUD_SERVICE_HEADER,
  ICLOUD_FILE_HEADER,
  SYNC_WAIT_MS,
} from "@/shared/icloud-file";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fileAbsenceLabel,
  ICLOUD_RECHECK_MS,
  useFilePresence,
} from "./use-file-presence";

vi.mock("./use-near-viewport", () => ({
  useNearViewport: () => ({ isNear: true, ref: { current: null } }),
}));
vi.mock("./use-cloud-downloads", () => ({
  useCloudDownloadPercent: () => undefined,
}));

const URL = "instrument://computer-x/Users/mac-user/notes.md";

/** A file channel answering each ask with the next of `answers`, the last for every ask after. */
function originAnswering(
  ...answers: { iCloud?: string; service?: string; status: number }[]
) {
  const fetch = vi.fn(() => {
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return Promise.resolve(
      new Response(null, {
        headers: {
          ...(answer?.iCloud ? { [ICLOUD_FILE_HEADER]: answer.iCloud } : {}),
          ...(answer?.service
            ? { [CLOUD_SERVICE_HEADER]: answer.service }
            : {}),
        },
        status: answer?.status ?? 200,
      }),
    );
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** Lets the timers run and the answers they ask for land. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useFilePresence", () => {
  it("asks again after a file on its way from iCloud Drive and fills in once it lands", async () => {
    const fetch = originAnswering(
      { iCloud: "waiting", status: 404 },
      { iCloud: "downloading", status: 200 },
      { status: 200 },
    );
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(0);
    // On its way, never missing: the card still opens it.
    expect(result.current).toMatchObject({
      absence: "waiting",
      iCloud: "waiting",
      isMissing: false,
    });

    await wait(ICLOUD_RECHECK_MS);
    expect(result.current).toMatchObject({
      iCloud: "downloading",
      isMissing: false,
    });

    await wait(ICLOUD_RECHECK_MS);
    expect(result.current.iCloud).toBeUndefined();
    expect(result.current.absence).toBeUndefined();
    expect(result.current.isMissing).toBe(false);
    await wait(ICLOUD_RECHECK_MS * 3);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("says a file that never lands hasn't synced only after the whole wait", async () => {
    originAnswering({ iCloud: "waiting", status: 404 });
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(0);
    await wait(SYNC_WAIT_MS - ICLOUD_RECHECK_MS);
    expect(result.current.iCloud).toBe("waiting");
    await wait(ICLOUD_RECHECK_MS);
    expect(result.current.iCloud).toBe("not-synced");
  });

  it("names the service a file is on its way from", async () => {
    originAnswering({
      iCloud: "waiting",
      service: "google-drive",
      status: 404,
    });
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(0);
    const { absence, service } = result.current;
    expect(absence && fileAbsenceLabel(absence, service)).toBe(
      "Waiting for Google Drive",
    );
  });

  it("says a file too large to download unasked isn't downloaded, and never that it hasn't synced", async () => {
    originAnswering({
      iCloud: "in-cloud",
      service: "icloud-drive",
      status: 200,
    });
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(SYNC_WAIT_MS + ICLOUD_RECHECK_MS);
    expect(result.current).toMatchObject({
      absence: "in-cloud",
      isMissing: false,
    });
  });

  it("says it hasn't synced at once while offline", async () => {
    originAnswering({ iCloud: "offline", status: 404 });
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(0);
    expect(result.current.iCloud).toBe("not-synced");
  });

  it("asks once after a file that is gone outside iCloud Drive", async () => {
    const fetch = originAnswering({ status: 404 });
    const { result } = renderHook(() => useFilePresence(URL));
    await wait(ICLOUD_RECHECK_MS * 3);
    expect(result.current.isMissing).toBe(true);
    expect(result.current.iCloud).toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
