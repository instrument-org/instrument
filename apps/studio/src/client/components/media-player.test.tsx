// A player taken off the page can never sound again, and one player sounds
// at a time, whatever else still holds its element.
import { togglePlayerIn } from "@/client/lib/media-players";
import { renderWithProviders } from "@/tests/render";
import { fireEvent } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import { AudioPlayer, VideoPlayer } from "./media-player";

const player = (src: string, autoPlay = false) => (
  <AudioPlayer autoPlay={autoPlay} name={src} onError={vi.fn()} src={src} />
);

describe("media player session", () => {
  let pause: MockInstance<HTMLMediaElement["pause"]>;
  beforeEach(() => {
    pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("never renders autoplay, and plays only once mounted", () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    const view = renderWithProviders(player("file:///song-a.mp3", true));
    const media = view.container.querySelector("audio");
    expect(media?.hasAttribute("autoplay")).toBe(false);
    expect(play.mock.contexts).toEqual([media]);
  });

  it("pauses and empties its element once it leaves the page", () => {
    const view = renderWithProviders(player("file:///song-a.mp3"));
    const media = view.container.querySelector("audio");
    expect(media?.getAttribute("src")).toBe("file:///song-a.mp3");
    view.unmount();
    expect(media?.isConnected).toBe(false);
    expect(media?.hasAttribute("src")).toBe(false);
    expect(pause).toHaveBeenCalled();
  });

  it("plays and pauses only the player inside what it is given", () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    renderWithProviders(player("file:///song-a.mp3"));
    const inside = renderWithProviders(player("file:///song-b.mp3"));
    const media = inside.container.querySelector("audio");
    if (!media) {
      throw new Error("no audio element");
    }
    expect(togglePlayerIn(inside.container)).toBe(true);
    expect(play.mock.contexts).toEqual([media]);
    Object.defineProperty(media, "paused", { value: false });
    expect(togglePlayerIn(inside.container)).toBe(true);
    expect(pause.mock.contexts).toEqual([media]);
    expect(togglePlayerIn(document.createElement("div"))).toBe(false);
  });

  it("pauses every other player when one starts", () => {
    const first = renderWithProviders(player("file:///song-a.mp3"));
    const second = renderWithProviders(player("file:///song-b.mp3"));
    const playing = first.container.querySelector("audio");
    const starting = second.container.querySelector("audio");
    if (!playing || !starting) {
      throw new Error("no audio element");
    }
    Object.defineProperty(playing, "paused", { value: false });
    fireEvent.play(starting);
    expect(pause.mock.contexts).toEqual([playing]);
  });
});

describe("video player start", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
      () => undefined,
    );
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A video element whose length is known, recording where it is put. */
  function withLength(media: HTMLVideoElement, duration: number) {
    Object.defineProperty(media, "duration", { value: duration });
    let at = 0;
    Object.defineProperty(media, "currentTime", {
      get: () => at,
      set: (value: number) => {
        at = value;
      },
    });
  }

  const video = (startAt?: number) => (
    <VideoPlayer
      autoPlay={false}
      hostPath="/Users/mac-user/clip.mp4"
      onError={vi.fn()}
      src="file:///clip.mp4"
      {...(startAt === undefined ? {} : { startAt })}
    />
  );

  it("starts at the moment it is given once its length is known, and at another asked later", () => {
    const view = renderWithProviders(video(12.5));
    const media = view.container.querySelector("video");
    if (!media) {
      throw new Error("no video element");
    }
    withLength(media, 30);
    fireEvent.loadedMetadata(media);
    expect(media.currentTime).toBe(12.5);

    Object.defineProperty(media, "readyState", {
      value: HTMLMediaElement.HAVE_METADATA,
    });
    view.rerender(video(40));
    // Never past the end.
    expect(media.currentTime).toBe(30);
  });

  it("starts at the start where no moment is given", () => {
    const view = renderWithProviders(video());
    const media = view.container.querySelector("video");
    if (!media) {
      throw new Error("no video element");
    }
    withLength(media, 30);
    fireEvent.loadedMetadata(media);
    expect(media.currentTime).toBe(0);
  });
});
