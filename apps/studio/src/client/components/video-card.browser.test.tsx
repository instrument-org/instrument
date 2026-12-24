import type * as RPCClient from "@/client/rpc/client";
import { holdingTimers } from "@/tests/held-timers";
import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { CardVersionContext } from "./card-version";
import { ThemeProvider } from "./theme-provider";
import { VideoCard } from "./video-card";

/**
 * What a video card shows at rest and under the pointer, and what a press on
 * it opens, which only a real layout engine and real pointer events answer.
 */

// A 16:9 video as ffprobe reads it, eight seconds long unless a test says
// otherwise. Its storyboard never comes; each ask is recorded, with whether
// it was given up.
const probed = vi.hoisted(() => ({ durationSeconds: 8 }));
const storyboardAsks = vi.hoisted((): { aborted: boolean }[] => []);
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof RPCClient>();
  const { skipToken } = await import("@tanstack/react-query");
  const routes: Record<PropertyKey, unknown> = {
    probeMedia: {
      queryOptions: ({ input }: { input: unknown }) => ({
        queryFn:
          input === skipToken
            ? skipToken
            : () =>
                Promise.resolve({
                  ...probed,
                  height: 720,
                  picture: true,
                  width: 1280,
                }),
        queryKey: ["probeMedia", input, probed.durationSeconds],
      }),
    },
    storyboard: {
      queryOptions: ({ input }: { input: unknown }) => ({
        queryFn:
          input === skipToken
            ? skipToken
            : ({ signal }: { signal: AbortSignal }) => {
                const ask = { aborted: false };
                storyboardAsks.push(ask);
                return new Promise((_, reject) => {
                  signal.addEventListener("abort", () => {
                    ask.aborted = true;
                    reject(new Error("The storyboard ask was given up"));
                  });
                });
              },
        queryKey: ["storyboard", input],
      }),
    },
  };
  const files = new Proxy(actual.rpcClient.files, {
    get: (target, key, receiver) =>
      routes[key] ?? Reflect.get(target, key, receiver),
  });
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});
// The system's picture of the video: a still at its shape.
vi.mock(import("@/client/lib/computer-file-url"), async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `http://files.localhost${hostPath}`,
  getComputerThumbnailUrl: () =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="100%" height="100%" fill="teal"/></svg>`,
    )}`,
  thumbnailUrlAtSize: (url: string) => url,
}));

const FILE = {
  filename: "walkthrough.mp4",
  hostPath: "/Users/casey/tasks/walk/walkthrough.mp4",
  url: "http://files.localhost/Users/casey/tasks/walk/walkthrough.mp4",
};

/** A file channel that answers every probe with `status`. */
function originAnswering(status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(null, {
          headers: { "content-length": "2400000" },
          status,
        }),
      ),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  probed.durationSeconds = 8;
  storyboardAsks.length = 0;
});

async function drawCard(onOpen = vi.fn()) {
  const result = await renderInBrowser(
    <ThemeProvider>
      <div style={{ width: 480 }}>
        <CardVersionContext value={{ number: 2 }}>
          <VideoCard file={FILE} onOpen={onOpen} />
        </CardVersionContext>
      </div>
    </ThemeProvider>,
  );
  const card = () =>
    result.container.querySelector<HTMLElement>("[data-slot='video-card']");
  const frame = () => card()?.querySelector<HTMLElement>(":scope > span");
  const time = () =>
    result.container.querySelector("[data-slot='video-time']")?.textContent;
  return { ...result, card, frame, onOpen, time };
}

test("rests as a still with its length, its version, and its name and size under it", async () => {
  originAnswering(200);
  const { card, container, time } = await drawCard();

  await expect.poll(time).toBe("0:08");
  await expect
    .poll(() => card()?.querySelector("[data-slot='file-size']")?.textContent)
    .toBe(" · 2.4 MB");
  expect(card()?.textContent).toContain("walkthrough.mp4");
  expect(card()?.textContent).toContain("v2");
  expect(container.querySelector("img")).not.toBeNull();
  // Nothing of the video is loaded until the pointer comes.
  expect(container.querySelectorAll("video")).toHaveLength(0);
});

test("skims to the moment under the pointer, and puts the still back when it leaves", async () => {
  originAnswering(200);
  const { container, frame, time } = await drawCard();
  await expect.poll(time).toBe("0:08");
  const box = frame();
  if (!box) {
    throw new Error("no frame");
  }

  // The middle of the frame is the middle of the video.
  await userEvent.hover(box);
  await expect.poll(time).toBe("0:04");
  expect(container.querySelectorAll("video")).toHaveLength(1);
  const playhead = container.querySelector("[data-slot='video-playhead']");
  expect(
    Math.round(
      ((playhead?.getBoundingClientRect().width ?? 0) /
        box.getBoundingClientRect().width) *
        100,
    ),
  ).toBe(50);
  // The line's controls join it.
  await expect
    .poll(() =>
      Math.round(
        container
          .querySelector("[data-slot='picture-actions']")
          ?.getBoundingClientRect().width ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  expect(
    container.querySelector("[data-slot='picture-actions']")?.textContent,
  ).toContain("Save as…");

  await userEvent.unhover(box);
  await expect.poll(time).toBe("0:08");
  expect(container.querySelector("[data-slot='video-playhead']")).toBeNull();
});

test("opens at the moment pressed on, and from the start from the keyboard", async () => {
  originAnswering(200);
  const { frame, onOpen, time } = await drawCard();
  await expect.poll(time).toBe("0:08");
  const open = page.getByRole("button", { name: "Open walkthrough.mp4" });

  await userEvent.click(open);
  expect(onOpen).toHaveBeenLastCalledWith(4);

  if (!frame()) {
    throw new Error("no frame");
  }
  await userEvent.unhover(open);
  (open.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  expect(onOpen).toHaveBeenLastCalledWith(undefined);
});

test("draws a video that is gone as its outline, its name and Missing", async () => {
  originAnswering(404);
  const { card, container } = await drawCard();

  await expect.poll(() => card()?.textContent).toContain("Missing");
  expect(card()?.textContent).toContain("walkthrough.mp4");
  expect(container.querySelector("button")).toBeNull();
});

test("asks for a long video's storyboard only once the pointer stays, and gives the ask up when it leaves", async () => {
  probed.durationSeconds = 60;
  originAnswering(200);
  const { frame, time } = await drawCard();
  await expect.poll(time).toBe("1:00");
  const box = frame();
  if (!box) {
    throw new Error("no frame");
  }

  // Crossed: no ask, however long the crossing takes, and none once the
  // timers still set have run and what they set has been drawn.
  await holdingTimers(async () => {
    await userEvent.hover(box);
    await userEvent.unhover(box);
  });
  for (let paint = 0; paint < 2; paint++) {
    await new Promise(requestAnimationFrame);
  }
  expect(storyboardAsks).toHaveLength(0);

  // Stayed on: asked, and given up on leaving before it came.
  await userEvent.hover(box);
  await expect.poll(() => storyboardAsks.length).toBe(1);
  await userEvent.unhover(box);
  await expect.poll(() => storyboardAsks[0]?.aborted).toBe(true);
});
