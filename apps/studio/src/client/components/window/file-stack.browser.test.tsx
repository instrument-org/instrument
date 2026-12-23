import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, onTestFinished, vi } from "vitest";

import pictureUrl from "../../assets/app-icon-stylized.png?url";
import { FileStack, type StackItem, stackOf } from "./file-stack";
import { FilesPreviewBody } from "./files-preview";

const photos = (count: number): StackItem[] =>
  Array.from({ length: count }, (_, at) => ({
    hostPath: `/photos/${at}.png`,
    kind: "file",
    kindLabel: "PNG Image",
    name: `${at}.png`,
    previewImageUrl: `${new URL(pictureUrl, location.href).href}?photo=${at}`,
  }));

it("loads only the three a sweep of 200 photos starts and rests on", async () => {
  const all = photos(200);
  const asked = new Set<string>();
  const observer = new MutationObserver(() => {
    for (const { src } of document.images) {
      asked.add(new URL(src).search);
    }
  });
  observer.observe(document, {
    attributes: true,
    childList: true,
    subtree: true,
  });
  onTestFinished(() => {
    observer.disconnect();
  });
  const sweptTo = (from: number) => (
    <FileStack className="w-64" items={stackOf(all.slice(from))} />
  );
  const screen = await renderInBrowser(sweptTo(197));
  await expect.poll(() => asked.size).toBe(3);
  // Up through the rows, each one the new front, a key's repeat apart on a
  // clock of the test's own: on a slow computer a render can outlast the rest.
  vi.useFakeTimers({ toFake: ["clearTimeout", "setTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  for (let from = 196; from >= 0; from -= 1) {
    await screen.rerender(sweptTo(from));
    vi.advanceTimersByTime(30);
  }
  vi.advanceTimersByTime(1000);
  await expect.poll(() => asked.has("?photo=0")).toBe(true);
  expect([...asked].toSorted()).toEqual(
    [0, 1, 2, 197, 198, 199].map((at) => `?photo=${at}`).toSorted(),
  );
});

it("keeps the count and size on screen in a pane too low for the stack", async () => {
  const body = (height: number) => (
    <div style={{ height, width: 340 }}>
      <FilesPreviewBody
        onOpen={() => {}}
        page={null}
        shown={{
          count: 200,
          kind: "several",
          size: "748 MB in all",
          stack: stackOf(photos(200)),
        }}
      />
    </div>
  );
  const screen = await renderInBrowser(body(600));
  const stack = () =>
    screen.container.querySelector("[data-slot=file-stack]")?.clientWidth ?? 0;
  const roomy = stack();
  await screen.rerender(body(200));
  const pane = screen.container.firstElementChild?.getBoundingClientRect();
  const size = screen
    .getByText("748 MB in all")
    .element()
    .getBoundingClientRect();
  expect(size.bottom).toBeLessThan(pane?.bottom ?? 0);
  expect(stack()).toBeGreaterThan(40);
  expect(stack()).toBeLessThan(roomy);
});
