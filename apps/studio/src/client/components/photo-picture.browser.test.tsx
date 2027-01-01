import { lookAtAtom } from "@/client/components/window/look-at";
import { UNTRUSTED_TASK_FILE_IMAGE_KINDS } from "@/client/lib/image-policy";
import { renderInBrowser } from "@/tests/render-browser";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";

import { Markdown } from "./markdown";

const { asked, here, jpeg } = vi.hoisted(() => {
  const canvas = new OffscreenCanvas(1024, 512);
  canvas.getContext("2d")?.fillRect(0, 0, 10, 10);
  return {
    asked: [] as { download: boolean; id: string; longest: number }[],
    /** The ids in Photos on this Mac. */
    here: new Set<string>(),
    // Encoded once, before any test: on CI it has taken about a second, which
    // is as long as a poll waits.
    jpeg: canvas.convertToBlob({ type: "image/jpeg" }),
  };
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: async (route, input) => {
        if (route !== "mac.photoPicture") {
          return undefined;
        }
        // `as`: a stand-in route is handed its input untyped.
        const ask = input as (typeof asked)[number];
        asked.push(ask);
        if (!here.has(ask.id)) {
          return { status: "missing" };
        }
        return { jpeg: await jpeg, status: "here" };
      },
    },
  ),
}));

beforeAll(async () => {
  await jpeg;
});

beforeEach(() => {
  asked.length = 0;
  here.clear();
  here.add("DOG/L0/001");
});

const REPLY =
  "![The dog](instrument://photo/DOG/L0/001)\n![The cat](instrument://photo/CAT/L0/001)";

test("shows a reply's photos in a row, says which one isn't here, and opens one large", async () => {
  const { store } = await renderInBrowser(
    <div style={{ width: 700 }}>
      <Markdown markdown={REPLY} />
    </div>,
  );
  await expect
    .element(page.getByText("Not in Photos on this Mac", { exact: false }))
    .toBeVisible();
  const photo = page.getByRole("img", { name: "The dog" });
  await expect
    .poll(() => photo.element().getBoundingClientRect().width)
    .toBeGreaterThan(200);
  const { height, width } = photo.element().getBoundingClientRect();
  expect(width / height).toBeCloseTo(2, 1);
  expect(asked.map((ask) => ask.longest)).toEqual([1024, 1024]);

  await page.getByRole("button", { name: "Open The dog" }).click();
  await expect
    .poll(() => asked.at(-1))
    .toEqual({ download: true, id: "DOG/L0/001", longest: 2560 });
  const small = photo.element().getAttribute("src");
  await expect
    .poll(() => {
      const shown = store.get(lookAtAtom);
      const url = shown?.kind === "picture" ? shown.picture.url : undefined;
      return url !== undefined && url !== small;
    })
    .toBe(true);
});

test("asks again for a photo that wasn't here when the window comes back", async () => {
  here.clear();
  await renderInBrowser(<Markdown markdown={REPLY} />);
  await expect
    .element(
      page.getByText("Not in Photos on this Mac", { exact: false }).nth(1),
    )
    .toBeVisible();
  here.add("DOG/L0/001");
  here.add("CAT/L0/001");
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("img", { name: "The cat" }))
    .toBeVisible();
  const drawn = asked.length;
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("img", { name: "The dog" }))
    .toBeVisible();
  expect(asked.length).toBe(drawn);
});

test("draws no photo a file on the computer names", async () => {
  const { container } = await renderInBrowser(
    <Markdown
      fileHostPath="/Users/mac-user/Downloads/notes.md"
      imageKinds={UNTRUSTED_TASK_FILE_IMAGE_KINDS}
      markdown={REPLY}
    />,
  );
  await expect.element(page.getByText("The dog")).toBeVisible();
  expect(container.querySelector('[data-slot="picture-card"]')).toBeNull();
  expect(asked).toEqual([]);
});
