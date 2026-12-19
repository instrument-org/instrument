import { CLOUD_SERVICE_HEADER, ICLOUD_FILE_HEADER } from "@/shared/icloud-file";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useFileRowRuns } from "./use-open-target";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(vi.fn(), { error: toastError }),
}));
// Show in Files failing, as it does for a file that isn't there.
vi.mock("@/client/lib/show-in-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/show-in-files")>()),
  showInFolder: () => Promise.reject(new Error("not there")),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  toastError.mockClear();
});

describe("useFileRowRuns", () => {
  it("says a file a row failed on hasn't synced from its service yet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(null, {
            headers: {
              [CLOUD_SERVICE_HEADER]: "dropbox",
              [ICLOUD_FILE_HEADER]: "waiting",
            },
            status: 404,
          }),
        ),
      ),
    );
    const { result } = renderHook(() => useFileRowRuns());
    result
      .current(
        () => "/Users/mac-user/Library/CloudStorage/Dropbox/notes.md",
        "file",
      )
      .showInFiles?.run();
    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "It hasn’t synced from Dropbox yet",
        expect.anything(),
      );
    });
  });
});
