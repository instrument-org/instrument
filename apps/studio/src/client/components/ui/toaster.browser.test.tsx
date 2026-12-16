import * as DialogPrimitive from "@radix-ui/react-dialog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { toast } from "@/client/lib/toast";
import { toastList } from "@/client/lib/toast-list";
import { letGo, moveBy, pressOn } from "@/tests/pointer-drag";
import { renderInBrowser } from "@/tests/render-browser";

import { ThemeProvider } from "../theme-provider";
import { Toaster } from "./toaster";

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => false,
}));

afterEach(async () => {
  toastList.dismiss();
  await expect.poll(() => toastList.getToasts().length).toBe(0);
});

async function drawToaster(zoom = 1) {
  await renderInBrowser(
    <ThemeProvider>
      <div style={{ zoom }}>
        <Toaster />
      </div>
    </ThemeProvider>,
  );
}

/** The toast that says `words`, as the page draws it. */
function toastOf(words: string) {
  const node = page.getByText(words).element().closest("[data-toast]");
  if (!(node instanceof HTMLElement)) {
    throw new Error(`no toast says ${words}`);
  }
  return node;
}

/** Where a toast stands on screen, once it has stopped moving. */
async function settledTop(node: HTMLElement) {
  let previous = Number.NaN;
  await expect
    .poll(() => {
      const top = node.getBoundingClientRect().top;
      const settled = top === previous;
      previous = top;
      return settled;
    })
    .toBe(true);
  return previous;
}

it("keeps a loading toast's spinner beside its words", async () => {
  await drawToaster();
  toast.loading("Sending your feedback…");
  await expect.element(page.getByText("Sending your feedback…")).toBeVisible();

  const icon = toastOf("Sending your feedback…").querySelector("[data-icon]");
  const title = toastOf("Sending your feedback…").querySelector("[data-title]");
  expect(icon!.getBoundingClientRect().right).toBeLessThanOrEqual(
    title!.getBoundingClientRect().left,
  );
});

it("announces a toast as it comes up, leaving out the keys it hides", async () => {
  await drawToaster();
  toast("Moved the file to the Trash", {
    action: {
      label: (
        <>
          Undo <span aria-hidden>⌘Z</span>
        </>
      ),
      onClick() {},
    },
  });
  await expect
    .element(page.getByRole("status").filter({ hasText: "Notification" }))
    .toHaveTextContent("Notification Moved the file to the Trash Undo");
});

it("leaves Escape to an open dialog, keeping the toast", async () => {
  const onOpenChange = vi.fn();
  await renderInBrowser(
    <>
      <DialogPrimitive.Root onOpenChange={onOpenChange} open>
        <DialogPrimitive.Content aria-describedby={undefined}>
          <DialogPrimitive.Title>Settings</DialogPrimitive.Title>
        </DialogPrimitive.Content>
      </DialogPrimitive.Root>
      <Toaster />
    </>,
  );
  toast("Copied the link", { duration: Infinity });
  await expect.element(page.getByText("Copied the link")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(toastList.getToasts().map((shown) => shown.leaving)).toEqual([
    undefined,
  ]);
});

describe("the main toaster", () => {
  it("shows one toast at a time, a newer one taking the older one's place", async () => {
    await drawToaster();
    toast("Copied the link");
    await expect.element(page.getByText("Copied the link")).toBeVisible();

    toast("Moved the file to the Trash");
    await expect
      .element(page.getByText("Moved the file to the Trash"))
      .toBeVisible();
    await expect
      .poll(() => page.getByText("Copied the link").query())
      .toBeNull();
  });

  it("keeps a loading toast waiting behind a newer one, and brings it back when that one goes", async () => {
    await drawToaster();
    toast.loading("Syncing chats");
    await expect.element(page.getByText("Syncing chats")).toBeVisible();

    const copied = toast("Copied the link");
    await expect.element(page.getByText("Copied the link")).toBeVisible();
    const syncing = toastOf("Syncing chats");
    await expect.poll(() => getComputedStyle(syncing).opacity).toBe("0");

    toast.dismiss(copied);
    await expect.poll(() => getComputedStyle(syncing).opacity).toBe("1");
  });

  it("holds a toast's clock while the pointer is on it", async () => {
    await drawToaster();
    toast("Copied the link", { duration: 300 });
    await userEvent.hover(page.getByText("Copied the link"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(page.getByText("Copied the link").query()).not.toBeNull();

    await userEvent.unhover(page.getByText("Copied the link"));
    await expect
      .poll(() => page.getByText("Copied the link").query())
      .toBeNull();
  });
});

// The app zooms its whole UI with CSS `zoom` on `ZoomRoot`, and the toasters
// stand inside it. The pointer's coordinates are on-screen px while a swipe is
// spent on a `translate` in the toast's layout px, so a swipe that took the
// pointer's distance as it is would move a toast twice as far as the pointer
// at 2x (`docs/findings/css-zoom-rect-vs-layout-px.md`). Only a real browser
// can show it: jsdom lays nothing out.
describe("a swipe at 2x", () => {
  it("keeps the toast under the pointer, and puts it back when let go short", async () => {
    await drawToaster(2);
    const onDismiss = vi.fn();
    toast("Copied the link", { duration: Infinity, onDismiss });
    await expect.element(page.getByText("Copied the link")).toBeVisible();
    const node = toastOf("Copied the link");
    const rest = await settledTop(node);

    await pressOn(page.getByText("Copied the link"));
    await moveBy(0, 30);
    expect(node.getBoundingClientRect().top - rest).toBeCloseTo(30, 0);

    // Slowly enough that letting go isn't a throw.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await letGo();
    expect(await settledTop(node)).toBeCloseTo(rest, 0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("takes the toast away past the distance", async () => {
    await drawToaster(2);
    const onDismiss = vi.fn();
    toast("Copied the link", { duration: Infinity, onDismiss });
    await expect.element(page.getByText("Copied the link")).toBeVisible();

    await pressOn(page.getByText("Copied the link"));
    await moveBy(0, 120);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await letGo();
    await expect
      .poll(() => page.getByText("Copied the link").query())
      .toBeNull();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  // A release the page never sees (a window drag region, an OS gesture) would
  // otherwise leave the toast following the pointer about.
  it.each<[string, (node: HTMLElement) => void]>([
    [
      "a cancel",
      () => {
        window.dispatchEvent(
          new PointerEvent("pointercancel", { pointerId: 1 }),
        );
      },
    ],
    [
      "a lost capture",
      (node) => {
        node.releasePointerCapture(1);
      },
    ],
    [
      "a move with no button held",
      () => {
        window.dispatchEvent(new PointerEvent("pointermove", { buttons: 0 }));
      },
    ],
  ])("ends at %s", async (_, endWithoutRelease) => {
    await drawToaster(2);
    toast("Copied the link", { duration: Infinity });
    await expect.element(page.getByText("Copied the link")).toBeVisible();
    const node = toastOf("Copied the link");
    const rest = await settledTop(node);

    await pressOn(page.getByText("Copied the link"));
    await moveBy(0, 30);
    expect(node.getBoundingClientRect().top - rest).toBeCloseTo(30, 0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    endWithoutRelease(node);

    await moveBy(0, 30);
    expect(await settledTop(node)).toBeCloseTo(rest, 0);
    await letGo();
    expect(page.getByText("Copied the link").query()).not.toBeNull();
  });
});

describe("a stack", () => {
  // Each card is measured at its layout height, which is what lays it out:
  // measured on screen, an open stack's gaps would grow with the zoom twice.
  it("peeks shut and opens under the pointer with its gap at 2x", async () => {
    await renderInBrowser(
      <div style={{ zoom: 2 }}>
        <Toaster
          id="stack"
          position="bottom-left"
          toastClassName="w-(--width) bg-popover p-2"
          visibleToasts={3}
        />
      </div>,
    );
    for (const words of ["First", "Second", "Third"]) {
      toast(words, { duration: Infinity, toasterId: "stack" });
    }
    await expect.element(page.getByText("Third")).toBeVisible();

    // Shut, the card behind peeks out a gap above the front one, cut to the
    // front one's height and scaled down a twentieth about its middle.
    const front = toastOf("Third");
    const behind = toastOf("Second");
    await settledTop(front);
    await settledTop(behind);
    const frontHeight = front.offsetHeight;
    expect(
      front.getBoundingClientRect().top - behind.getBoundingClientRect().top,
    ).toBeCloseTo((8 - frontHeight * 0.025) * 2, 0);

    await userEvent.hover(page.getByText("Third"));

    const cards = ["Third", "Second", "First"].map(toastOf);
    for (const card of cards) {
      await settledTop(card);
    }
    const rects = cards.map((card) => card.getBoundingClientRect());
    for (const [index, rect] of rects.entries()) {
      const below = rects[index - 1];
      if (below) {
        expect(below.top - rect.bottom).toBeCloseTo(8 * 2, 0);
      }
    }
  });
});
