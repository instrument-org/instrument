import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import videoUrl from "../../tests/fixtures/thirty-seconds.webm?url";
import { FileViewer } from "./file-viewer";
import { ThemeProvider } from "./theme-provider";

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

it("scrolls a file by the keys as soon as it is open", async () => {
  const beds = Array.from({ length: 200 }, (_, bed) => `{"bed": ${bed}}`);
  const screen = await renderInBrowser(
    <ThemeProvider>
      <div style={{ height: 500, width: 700 }}>
        <FileViewer
          className="h-full"
          file={{
            filename: "beds.jsonl",
            hostPath: "/garden/beds.jsonl",
            url: URL.createObjectURL(new Blob([beds.join("\n")])),
          }}
          keyboardHome
        />
      </div>
    </ThemeProvider>,
  );
  const scroller = () => screen.container.querySelector("[role=grid]");
  await expect
    .poll(() => scroller()?.scrollHeight ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(1200);
  screen.container.querySelector<HTMLElement>("[data-keyboard-home]")?.focus();
  await userEvent.keyboard("{PageDown}");
  await expect.poll(() => scroller()?.scrollTop).toBeGreaterThan(300);
  await userEvent.keyboard("{End}");
  await expect
    .poll(() => {
      const {
        clientHeight = 0,
        scrollHeight = 0,
        scrollTop = 0,
      } = scroller() ?? {};
      return scrollHeight - clientHeight - scrollTop;
    })
    .toBeLessThan(2);
  await userEvent.keyboard("{Home}");
  await expect.poll(() => scroller()?.scrollTop).toBe(0);
});
