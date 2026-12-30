import { UNDO_LABEL } from "@/client/lib/undo-toast";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { toast } from "@/client/lib/toast";
import { toastList } from "@/client/lib/toast-list";
import { holdingTimers } from "@/tests/held-timers";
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

async function drawToaster() {
  await renderInBrowser(
    <ThemeProvider>
      <Toaster />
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

/** A toast's icon, where a swipe starts: one across its words selects them. */
function iconOf(words: string) {
  const icon = toastOf(words).querySelector("[data-icon]");
  if (!(icon instanceof HTMLElement)) {
    throw new Error(`no icon on the toast that says ${words}`);
  }
  return page.elementLocator(icon);
}

/** Where a toast stands on screen, once it has stopped moving. */
async function settled(node: HTMLElement, side: "left" | "top") {
  let previous = Number.NaN;
  await expect
    .poll(() => {
      const at = node.getBoundingClientRect()[side];
      const isStill = at === previous;
      previous = at;
      return isStill;
    })
    .toBe(true);
  return previous;
}

const settledTop = (node: HTMLElement) => settled(node, "top");
const settledLeft = (node: HTMLElement) => settled(node, "left");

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

it("stands Undo beside the words, and any other button under a sentence", async () => {
  await drawToaster();
  const boxOf = (words: string, part: string) =>
    toastOf(words).querySelector(part)!.getBoundingClientRect();
  const description = "Something else has the folder open right now.";
  toast("Moved to Trash", {
    action: { label: UNDO_LABEL, onClick() {} },
    description,
    line: "notes.md",
  });
  toast.error("Couldn’t delete the chat", {
    action: { label: "Try again", onClick() {} },
    description,
    line: "Trip plans",
  });
  await expect.element(page.getByText("Try again")).toBeVisible();

  expect(boxOf("Moved to Trash", "[data-action]").left).toBeGreaterThanOrEqual(
    boxOf("Moved to Trash", "[data-content]").right,
  );
  expect(
    boxOf("Couldn’t delete the chat", "[data-action]").top,
  ).toBeGreaterThanOrEqual(
    boxOf("Couldn’t delete the chat", "[data-description]").bottom,
  );
});

it("cuts a long name in its middle, keeps what follows it, and reads it out whole", async () => {
  await drawToaster();
  const name = `${"quarterly planning notes and figures ".repeat(4)}final.xlsx`;
  toast("Moved 14 items to Trash", {
    action: { label: UNDO_LABEL, onClick() {} },
    line: { after: "and 13 more", isFile: true, text: name },
  });
  await expect
    .element(page.getByRole("status").filter({ hasText: "Notification" }))
    .toMatchTextContent(name);

  const shown = toastOf("Moved 14 items to Trash");
  const line = shown.querySelector<HTMLElement>("[data-line]")!;
  expect(line.querySelector("[aria-hidden]")).toMatchTextContent(/….*\.xlsx$/u);
  expect(line.lastElementChild).toHaveTextContent("and 13 more");
  expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  expect(line.offsetHeight).toBe(18);
  expect(shown.offsetWidth).toBe(380);
});

it("reads out a transfer once, not at each step of its progress", async () => {
  await drawToaster();
  const sync = (done: number) => {
    toast.loading("Syncing chats", {
      id: "sync",
      line: `${done} of 40`,
      progress: (done / 40) * 100,
    });
  };
  sync(1);
  const announced = page
    .getByRole("status")
    .filter({ hasText: "Notification" });
  await expect.element(announced).toMatchTextContent("1 of 40");
  sync(20);
  await expect
    .element(page.getByRole("progressbar"))
    .toHaveAttribute("aria-valuenow", "50");
  await expect.element(announced).not.toMatchTextContent("20 of 40");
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

describe("the toaster", () => {
  it("stacks the newest on top, each older one below it a twentieth smaller", async () => {
    await drawToaster();
    for (const words of ["First", "Second", "Third"]) {
      toast(words, { duration: Infinity });
    }
    await expect.element(page.getByText("First")).toBeVisible();
    const cards = ["Third", "Second", "First"].map(toastOf);
    for (const card of cards) {
      await settledTop(card);
    }
    for (const [index, card] of cards.entries()) {
      expect(
        card.getBoundingClientRect().height / card.offsetHeight,
      ).toBeCloseTo(1 - index * 0.05, 2);
      const above = cards[index - 1];
      if (above) {
        expect(
          card.getBoundingClientRect().top -
            above.getBoundingClientRect().bottom,
        ).toBeCloseTo(8, 0);
      }
    }
  });

  it("takes away the oldest toast past three, passing over a loading one", async () => {
    await drawToaster();
    toast.loading("Syncing chats");
    for (const words of ["First", "Second", "Third"]) {
      toast(words, { duration: 60_000 });
    }
    await expect.poll(() => page.getByText("First").query()).toBeNull();
    expect(page.getByText("Syncing chats").query()).not.toBeNull();
    expect(page.getByText("Second").query()).not.toBeNull();
    expect(page.getByText("Third").query()).not.toBeNull();
  });

  it("holds a toast's clock while the pointer is on it", async () => {
    await drawToaster();
    // The toast's clock could run out before the hover reaches it.
    await holdingTimers(async () => {
      toast("Copied the link", { duration: 300 });
      await userEvent.hover(page.getByText("Copied the link"));
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(page.getByText("Copied the link").query()).not.toBeNull();

    await userEvent.unhover(page.getByText("Copied the link"));
    await expect
      .poll(() => page.getByText("Copied the link").query())
      .toBeNull();
  });
});

describe("a toast shown again under its id", () => {
  const eased = (node: Element) =>
    node.getAnimations().filter((each) => !(each instanceof CSSTransition));

  it("eases its card from the size it had, and the words that changed", async () => {
    await drawToaster();
    const id = toast.loading("Checking for updates…");
    await expect.element(page.getByText("Checking for updates…")).toBeVisible();
    const card = toastOf("Checking for updates…");
    const right = card.getBoundingClientRect().right;
    const before = card.offsetWidth;

    toast("Version 3.2.0 is ready", {
      action: { label: "Restart", onClick() {} },
      id,
      line: "Restart to finish the update",
    });
    await expect.poll(() => eased(card).length).toBe(1);
    const [size] = eased(card);
    size?.pause();
    for (const [at, width] of [
      [0, before],
      [279, 380],
    ] as const) {
      size!.currentTime = at;
      expect(card.offsetWidth).toBeCloseTo(width, 0);
      expect(card.getBoundingClientRect().right).toBeCloseTo(right, 0);
    }
    size?.finish();
    expect(card.offsetWidth).toBe(380);
    // The old words fade where they stood, and go.
    await expect
      .poll(() => card.textContent)
      .not.toContain("Checking for updates");
  });

  it("leaves in place what the next step says too", async () => {
    await drawToaster();
    const id = toast("Deleted the chat", {
      action: { label: UNDO_LABEL, onClick() {} },
      line: "Boxes for Saturday",
    });
    await expect.element(page.getByText("Deleted the chat")).toBeVisible();
    const card = toastOf("Deleted the chat");
    toast.error("Couldn’t delete the chat", {
      action: { label: "Try again", onClick() {} },
      id,
      line: "Boxes for Saturday",
    });
    await expect
      .poll(() => eased(card.querySelector("[data-title]")!).length)
      .toBeGreaterThan(0);
    const fades = eased(card.querySelector("[data-line]")!).some((each) =>
      (each.effect as KeyframeEffect)
        .getKeyframes()
        .some((frame) => "opacity" in frame),
    );
    expect(fades).toBe(false);
  });

  it("gives its mark a beat where it says the same again", async () => {
    await drawToaster();
    toast.success("Copied", { line: "order-sheet.xlsx" });
    await expect.element(page.getByText("Copied")).toBeVisible();
    const mark = toastOf("Copied").querySelector("[data-icon]")!;
    expect(eased(mark)).toHaveLength(0);
    toast.success("Copied", { line: "order-sheet.xlsx" });
    await expect.poll(() => eased(mark).length).toBe(1);
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(1);
  });
});

describe("a swipe", () => {
  it("keeps the toast under the pointer, and puts it back when let go short", async () => {
    await drawToaster();
    const onDismiss = vi.fn();
    toast.success("Copied the link", { duration: Infinity, onDismiss });
    await expect.element(page.getByText("Copied the link")).toBeVisible();
    const node = toastOf("Copied the link");
    const rest = await settledLeft(node);

    await pressOn(iconOf("Copied the link"));
    await moveBy(30, 0);
    expect(node.getBoundingClientRect().left - rest).toBeCloseTo(30, 0);

    // Slowly enough that letting go isn't a throw.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await letGo();
    expect(await settledLeft(node)).toBeCloseTo(rest, 0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("takes the toast away past the distance", async () => {
    await drawToaster();
    const onDismiss = vi.fn();
    toast.success("Copied the link", { duration: Infinity, onDismiss });
    await expect.element(page.getByText("Copied the link")).toBeVisible();

    await pressOn(iconOf("Copied the link"));
    await moveBy(120, 0);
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
    await drawToaster();
    toast.success("Copied the link", { duration: Infinity });
    await expect.element(page.getByText("Copied the link")).toBeVisible();
    const node = toastOf("Copied the link");
    const rest = await settledLeft(node);

    await pressOn(iconOf("Copied the link"));
    await moveBy(30, 0);
    expect(node.getBoundingClientRect().left - rest).toBeCloseTo(30, 0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    endWithoutRelease(node);

    await moveBy(30, 0);
    expect(await settledLeft(node)).toBeCloseTo(rest, 0);
    await letGo();
    expect(page.getByText("Copied the link").query()).not.toBeNull();
  });
});
