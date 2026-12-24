// The player's keys answer as YouTube's do, from the moment it opens in a
// place of its own, and never take the keyboard from a folder's rows.
import { skipPlayerIn } from "@/client/lib/media-players";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import videoUrl from "../../tests/fixtures/thirty-seconds.webm?url";
import { VideoPlayer } from "./media-player";

const src = new URL(videoUrl, location.href).href;

function video(takesKeyboard?: boolean) {
  return (
    <VideoPlayer
      autoPlay={false}
      hostPath="/Users/sam/Movies/walk.webm"
      onError={() => undefined}
      src={src}
      {...(takesKeyboard === undefined ? {} : { takesKeyboard })}
    />
  );
}

/** The player's element and its video, once the video's length is known. */
async function loaded(root: HTMLElement) {
  await expect.poll(() => root.querySelector("video")?.duration).toBe(30);
  const player = root.querySelector<HTMLElement>("[data-preset]");
  const media = root.querySelector("video");
  if (!player || !media) {
    throw new Error("no player");
  }
  return { media, player };
}

/** A file's place, the viewer's home, which has the keyboard before the player opens in it. */
function FilePlace({ isOpen }: { isOpen: boolean }) {
  return (
    <div
      className="h-60 w-96"
      data-keyboard-home="3"
      data-testid="home"
      tabIndex={-1}
    >
      {isOpen ? video() : null}
      <button type="button">Elsewhere</button>
    </div>
  );
}

it("takes the keyboard from its file's place, so its keys answer with no click", async () => {
  const screen = await renderInBrowser(<FilePlace isOpen={false} />);
  const home = screen.getByTestId("home").element();
  if (!(home instanceof HTMLElement)) {
    throw new Error("no home");
  }
  home.focus();
  await screen.rerender(<FilePlace isOpen />);
  const { media, player } = await loaded(screen.container);
  expect(document.activeElement).toBe(player);

  // YouTube's steps: 5 s on the arrows, 10 s on L.
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => media.currentTime).toBe(5);
  await userEvent.keyboard("l");
  await expect.poll(() => media.currentTime).toBe(15);

  // Paused, the period steps one frame on.
  await userEvent.keyboard(".");
  await expect.poll(() => media.currentTime).toBeCloseTo(15 + 1 / 30, 3);

  // Back in the file's place, as a tab come back to puts it, the keyboard
  // goes on into the player.
  screen.getByRole("button", { name: "Elsewhere" }).element().focus();
  home.focus();
  expect(document.activeElement).toBe(player);
});

it("gives the keyboard back to the row it was on when pressed beside a folder", async () => {
  const screen = await renderInBrowser(
    <div className="w-96">
      <div data-testid="row" role="option" aria-selected tabIndex={0}>
        walk.webm
      </div>
      <div className="h-60">{video(false)}</div>
    </div>,
  );
  const { media, player } = await loaded(screen.container);
  const row = screen.getByTestId("row").element();
  if (!(row instanceof HTMLElement)) {
    throw new Error("no row");
  }
  row.focus();

  await userEvent.click(player, { position: { x: 20, y: 20 } });
  expect(document.activeElement).toBe(row);

  // The row's ← and → skip it from there. The click played it, as a click
  // on a video does once it is no double click.
  await expect.poll(() => media.paused).toBe(false);
  media.pause();
  const from = media.currentTime;
  expect(skipPlayerIn(screen.container, "right")).toBe(true);
  await expect.poll(() => media.currentTime).toBeCloseTo(from + 5, 1);
  expect(skipPlayerIn(document.createElement("div"), "right")).toBe(false);
});

it("opens the volume over its button at an app zoom", async () => {
  const screen = await renderInBrowser(
    <div
      style={{ height: 300, margin: "200px 0 0 60px", width: 500, zoom: 1.5 }}
    >
      {video()}
    </div>,
  );
  await loaded(screen.container);
  const mute = screen.getByRole("button", { name: "Mute" });
  await userEvent.hover(mute);
  const button = mute.element().getBoundingClientRect();
  const popup = () =>
    document
      .querySelector('[role="slider"][aria-label="Volume"]')
      ?.closest("[popover]")
      ?.getBoundingClientRect();
  await expect.poll(() => popup()?.width ?? 0).toBeGreaterThan(0);
  await expect
    .poll(() => {
      const box = popup();
      return box && box.left + box.width / 2 - (button.left + button.width / 2);
    })
    .toBeCloseTo(0, 0);
  expect(popup()?.bottom).toBeLessThanOrEqual(button.top);
});
