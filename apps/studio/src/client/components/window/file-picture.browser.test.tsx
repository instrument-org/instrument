import { CountedMark } from "@/client/components/counted-mark";
import { keepOpenedPicture } from "@/client/lib/opened-picture";
import { useWatchedFileUrl } from "@/client/hooks/use-watched-file-url";
import { renderInBrowser } from "@/tests/render-browser";
import { type QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";

import { FilePicture } from "./file-picture";

/** What the file channel answers for a listed file's picture. */
const pictureUrl = vi.hoisted(() =>
  vi.fn<(asked: { version: number | string }) => string>(),
);
vi.mock(import("@/client/lib/computer-file-url"), async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileAddress: (hostPath: string) => hostPath,
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) => hostPath,
  getComputerThumbnailUrl: pictureUrl,
  thumbnailUrlAtSize: (url: string) => url,
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { files: { keepOpenedPicture: { call: () => Promise.resolve(true) } } },
    {
      query: (route) =>
        route === "files.live.info" ? { modifiedAt: 1 } : undefined,
    },
  ),
}));

/** A picture of its own, since one that has loaded or failed is remembered. */
function pictureOf(color: string) {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="${color}"/></svg>`)}`;
}

const BROKEN = "data:image/png;base64,AAAA";

const imagesShown = () =>
  [...document.querySelectorAll("img")].filter(
    (img) => getComputedStyle(img).visibility === "visible",
  );
const boxOf = (container: HTMLElement) => {
  const { height, width } =
    container.firstElementChild?.getBoundingClientRect() ?? new DOMRect();
  return { height, width };
};
const BOX = { height: 16, width: 16 };

/** The watch of the viewer that has the file open says it was written, or is gone. */
function says(queryClient: QueryClient, info: null | { modifiedAt: number }) {
  const [live] = queryClient
    .getQueryCache()
    .findAll()
    .filter((query) => JSON.stringify(query.queryKey).includes("live"));
  queryClient.setQueryData(live?.queryKey ?? [], info);
}

beforeEach(() => {
  pictureUrl.mockReset();
});

test("a picture takes the place of its icon in the same box", async () => {
  pictureUrl.mockReturnValue(pictureOf("teal"));
  // The picture can load before the first look at the box, so the component
  // hears of it only once the test has looked.
  const hold = (event: Event) => event.stopPropagation();
  const loading = new Promise((resolve) => {
    document.addEventListener("load", resolve, { capture: true, once: true });
  });
  document.addEventListener("load", hold, { capture: true });
  const { container } = await renderInBrowser(
    <FilePicture hostPath="/pictures/harbor.heic" name="harbor.heic" />,
  );
  await loading;
  document.removeEventListener("load", hold, { capture: true });
  expect(imagesShown()).toHaveLength(0);
  expect(container.querySelector("svg")).not.toBeNull();
  expect(boxOf(container)).toEqual(BOX);

  document.querySelector("img")?.dispatchEvent(new Event("load"));
  await vi.waitFor(() => {
    expect(imagesShown()).toHaveLength(1);
  });
  expect(container.querySelector("svg")).toBeNull();
  expect(boxOf(container)).toEqual(BOX);
});

test("a picture there is none of keeps its icon", async () => {
  const failed = new Promise((resolve) => {
    // An image's error does not bubble.
    document.addEventListener("error", resolve, { capture: true, once: true });
  });
  pictureUrl.mockReturnValue(BROKEN);
  const { container } = await renderInBrowser(
    <FilePicture hostPath="/pictures/kayak.png" name="kayak.png" />,
  );
  await failed;
  await vi.waitFor(() => {
    expect(document.querySelector("img")).toBeNull();
  });
  expect(container.querySelector("svg")).not.toBeNull();
  expect(boxOf(container)).toEqual(BOX);
});

test("a picture with none kept shows once a viewer has had one kept", async () => {
  pictureUrl.mockImplementation(({ version }) =>
    String(version).includes("kept")
      ? pictureOf("olive")
      : "data:image/png;base64,BBBB",
  );
  const failed = new Promise((resolve) => {
    document.addEventListener("error", resolve, { capture: true, once: true });
  });
  const { queryClient } = await renderInBrowser(
    <FilePicture hostPath="/pictures/ferry.png" name="ferry.png" />,
  );
  await failed;
  expect(imagesShown()).toHaveLength(0);
  keepOpenedPicture(queryClient, "/pictures/ferry.png");
  await vi.waitFor(() => {
    expect(imagesShown()).toHaveLength(1);
  });
});

test("a row drawn a minute later asks again, showing the last picture meanwhile", async () => {
  const [before, after] = [pictureOf("coral"), pictureOf("indigo")];
  const asked: unknown[] = [];
  pictureUrl.mockImplementation(({ version }) => {
    asked.push(version);
    return version === asked[0] ? before : after;
  });
  const row = (key: string) => (
    <FilePicture hostPath="/pictures/pier.png" key={key} name="pier.png" />
  );
  const { container, rerender } = await renderInBrowser(row("first"));
  await vi.waitFor(() => {
    expect(imagesShown().map((img) => img.src)).toEqual([before]);
  });

  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
  await rerender(row("a minute later"));
  clock.mockRestore();
  expect(container.querySelector("svg")).toBeNull();
  await vi.waitFor(() => {
    expect(imagesShown().map((img) => img.src)).toEqual([after]);
  });
});

test("a mark counting several pictures shows their kind", async () => {
  pictureUrl.mockReturnValue(pictureOf("navy"));
  const mark = (count: number) => (
    <CountedMark count={count}>
      <FilePicture hostPath="/pictures/lighthouse.png" name="lighthouse.png" />
    </CountedMark>
  );
  const { container, rerender } = await renderInBrowser(mark(1));
  await vi.waitFor(() => {
    expect(imagesShown()).toHaveLength(1);
  });
  await rerender(mark(3));
  expect(imagesShown()).toHaveLength(0);
  expect(container.querySelector("svg")).not.toBeNull();
});

test("a picture follows its file while a viewer has it open", async () => {
  const pictures = new Map([
    [1, pictureOf("olive")],
    [2, pictureOf("maroon")],
  ]);
  pictureUrl.mockImplementation(
    ({ version }) => pictures.get(version === 2 ? 2 : 1) ?? BROKEN,
  );
  function Open() {
    useWatchedFileUrl("/pictures/poster.png");
    return <FilePicture hostPath="/pictures/poster.png" name="poster.png" />;
  }
  const { container, queryClient } = await renderInBrowser(<Open />);
  await vi.waitFor(() => {
    expect(imagesShown().map((img) => img.src)).toEqual([pictures.get(1)]);
  });

  says(queryClient, { modifiedAt: 2 });
  await vi.waitFor(() => {
    expect(imagesShown().map((img) => img.src)).toEqual([pictures.get(2)]);
  });

  says(queryClient, null);
  await vi.waitFor(() => {
    expect(imagesShown()).toHaveLength(0);
  });
  expect(container.querySelector("svg")).not.toBeNull();
});
