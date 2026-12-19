import { togglePlayerIn } from "@/client/lib/media-players";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import pictureUrl from "../../assets/app-icon-stylized.png?url";
import videoUrl from "../../../tests/fixtures/no-duration.webm?url";
import { type FileSystemFileItem } from "../extend/file-system-types";
import { renderFileStage } from "./file-stage";

const video: FileSystemFileItem = {
  contentType: "video/webm",
  kind: "file",
  metadata: { hostPath: "/Users/sam/Movies/walk.webm" },
  path: "/Users/sam/Movies/walk.webm",
  previewImageUrl: new URL(pictureUrl, location.href).href,
  url: new URL(videoUrl, location.href).href,
};

it("plays a video in the preview of one file only once its play button is pressed", async () => {
  // The player loads on the first press; loaded here, so a cold run's
  // transform of Video.js never outlasts the wait for the `<video>`.
  await import("../media-player");
  const screen = await renderInBrowser(
    <div className="w-96">{renderFileStage(video, { playable: true })}</div>,
  );
  const play = screen.getByRole("button", { name: "Play" });
  await expect.element(play).toBeVisible();
  expect(screen.container.querySelector("video")).toBeNull();
  await play.click();
  await expect
    .poll(() => screen.container.querySelector("[data-stage-playing] video"))
    .not.toBeNull();
});

it("draws a video among several selected as its picture alone", async () => {
  const screen = await renderInBrowser(
    <div className="w-96">{renderFileStage(video)}</div>,
  );
  await expect.poll(() => screen.container.querySelector("img")).not.toBeNull();
  expect(screen.container.querySelector("button")).toBeNull();
});

it("draws a sound in the preview of one file as a player waiting for a press", async () => {
  await import("../media-player");
  const screen = await renderInBrowser(
    <div className="w-96">
      {renderFileStage(
        {
          ...video,
          contentType: "audio/webm",
          metadata: { hostPath: "/Users/sam/Music/memo.webm" },
          path: "/Users/sam/Music/memo.webm",
          previewImageUrl: null,
        },
        { playable: true },
      )}
    </div>,
  );
  await expect
    .poll(() => screen.container.querySelector("audio"))
    .not.toBeNull();
  expect(screen.container.querySelector("audio")?.paused).toBe(true);
});

it("draws a video the system has no picture of as its own first frame, with a play button", async () => {
  const screen = await renderInBrowser(
    <div className="w-96">
      {renderFileStage({ ...video, previewImageUrl: null }, { playable: true })}
    </div>,
  );
  await expect
    .element(screen.getByRole("button", { name: "Play" }))
    .toBeVisible();
  expect(screen.container.querySelector("video")?.muted).toBe(true);
});

it("leaves a sound in the columns preview to its own button when Space is pressed beside it", async () => {
  await import("../media-player");
  const screen = await renderInBrowser(
    <div className="w-96">
      {renderFileStage(
        {
          ...video,
          contentType: "audio/webm",
          metadata: { hostPath: "/Users/sam/Music/memo.webm" },
          path: "/Users/sam/Music/memo.webm",
          previewImageUrl: null,
        },
        { playable: true },
      )}
    </div>,
  );
  await expect
    .poll(() => screen.container.querySelector("audio"))
    .not.toBeNull();
  // The Files screen's Space, which Quick Look has here.
  expect(togglePlayerIn(screen.container)).toBe(false);
  expect(screen.container.querySelector("audio")?.paused).toBe(true);
});
