import { SPINNER_DELAY_MS } from "@/client/components/file-loading";
import { ICLOUD_RECHECK_MS } from "@/client/hooks/use-file-presence";
import { ICLOUD_FILE_HEADER } from "@/shared/icloud-file";
import { withResolvers } from "radashi";
import { afterEach, expect, it, vi } from "vitest";

import { followPictureFile } from "./picture-file";

// The watch of the file never tells of a change.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("leaves a picture that loads while its file is asked after without a label", async () => {
  vi.useFakeTimers();
  const asked = withResolvers<Response>();
  const fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(() => asked.promise);
  const img = document.createElement("img");
  let isComplete = false;
  vi.spyOn(img, "complete", "get").mockImplementation(() => isComplete);
  const onAbsence = vi.fn();
  const stop = followPictureFile(img, "/pictures/harbor.png", onAbsence);
  await vi.advanceTimersByTimeAsync(SPINNER_DELAY_MS);
  expect(fetch).toHaveBeenCalledOnce();

  isComplete = true;
  img.dispatchEvent(new Event("load"));
  asked.resolve(
    new Response(null, { headers: { [ICLOUD_FILE_HEADER]: "downloading" } }),
  );
  await vi.advanceTimersByTimeAsync(ICLOUD_RECHECK_MS);
  expect(onAbsence).toHaveBeenLastCalledWith(undefined);
  stop();
});

it("gives up a picture's load when its document closes", () => {
  const img = document.createElement("img");
  vi.spyOn(img, "complete", "get").mockReturnValue(false);
  img.src = "instrument://computer/pictures/harbor.png";
  followPictureFile(img, "/pictures/harbor.png", vi.fn())();
  expect(img.hasAttribute("src")).toBe(false);
});
