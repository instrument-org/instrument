import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";

import videoUrl from "../../tests/fixtures/thirty-seconds.webm?url";
import { FileViewer } from "./file-viewer";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "files.probeMedia" ? { picture: true } : undefined,
    },
  ),
}));

/** A video at a path, at the address the viewer is handed before (no version) and after the watch on it answers. */
function video(folder: string, version?: number) {
  const url = new URL(videoUrl, location.href);
  url.searchParams.set("in", folder);
  if (version !== undefined) {
    url.searchParams.set("version", String(version));
  }
  return (
    <div className="h-80 w-96">
      <FileViewer
        editable
        file={{
          filename: "walk.webm",
          hostPath: `/${folder}/walk.webm`,
          url: url.href,
        }}
      />
    </div>
  );
}

it("plays a video on from where it was when its file is moved, and afresh when it is written", async () => {
  const screen = await renderInBrowser(video("trips", 1));
  await expect
    .poll(() => screen.container.querySelector("video")?.duration, {
      timeout: 10_000,
    })
    .toBe(30);
  const media = screen.container.querySelector("video");
  if (!media) {
    throw new Error("no video");
  }
  media.muted = true;
  media.currentTime = 12;
  media.playbackRate = 1.5;
  await media.play();

  await screen.rerender(video("walks"));
  await screen.rerender(video("walks", 1));
  await expect.poll(() => media.currentSrc).toMatch(/in=walks&version=1$/);
  await expect.poll(() => media.currentTime).toBeGreaterThan(12);
  expect(media.isConnected).toBe(true);
  expect(media.paused).toBe(false);
  expect(media.playbackRate).toBe(1.5);

  media.pause();
  const at = media.currentTime;
  await screen.rerender(video("trips", 1));
  await expect.poll(() => media.currentSrc).toMatch(/in=trips&version=1$/);
  await expect.poll(() => media.currentTime).toBe(at);
  expect(media.paused).toBe(true);

  await screen.rerender(video("trips", 2));
  await expect.poll(() => media.currentSrc).toMatch(/version=2$/);
  await expect.poll(() => media.duration).toBe(30);
  expect(media.currentTime).toBe(0);
});
