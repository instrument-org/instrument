import { Dialog } from "@/client/components/ui/dialog";
import { renderInBrowser } from "@/tests/render-browser";
import { type FeedbackRequest } from "@/client/atoms/report-dialog";
import { type FeedbackItem, MAX_REPORT_BYTES } from "@/shared/problem-reports";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { FeedbackDialogContent } from "./feedback-dialog";

const item = (id: string, kind: FeedbackItem["kind"], bytes: number) =>
  ({
    bytes,
    files: [{ content: id, path: `${id}.txt` }],
    id,
    kind,
    label: id,
  }) satisfies FeedbackItem;

const rpc = vi.hoisted(() => ({
  /** Whether the dialog's own gathering never settles. */
  stuck: false,
  sendFeedback: vi.fn<(input: { items: { id: string }[] }) => void>(),
  /** What the window showed of the dialog as the screenshot was taken. */
  shown: [] as string[],
}));

/** One transparent pixel, as the main process hands back a screenshot. */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// A chat over the report's cap, as the Windows test PC's was, which the main
// process trims to fit before the dialog sees it.
const described = () => ({
  chat: {
    item: item("chat", "chat", MAX_REPORT_BYTES + 1),
    title: "“A long chat”",
  },
  diagnostics: item("diagnostics", "diagnostics", 100),
});

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => false,
  useTabDeveloperMode: () => false,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    captures: {
      build: {
        queryOptions: () => ({
          queryFn: () => null,
          queryKey: ["captures.build"],
        }),
      },
    },
    problems: {
      describeFeedback: {
        call: async () => described(),
        queryOptions: () => ({
          queryFn: () =>
            rpc.stuck ? new Promise<never>(() => {}) : described(),
          queryKey: ["problems.describeFeedback"],
        }),
      },
      screenshotWindow: {
        call: () => {
          rpc.shown = ["dialog-content", "dialog-overlay"].map((slot) => {
            const element = document.querySelector(`[data-slot='${slot}']`);
            return element ? getComputedStyle(element).visibility : "gone";
          });
          return Promise.resolve(PIXEL);
        },
      },
      sendFeedback: { call: rpc.sendFeedback },
      writeups: {
        queryOptions: ({ input }: { input: unknown }) => ({
          queryFn: () => input,
          queryKey: ["problems.writeups", input],
        }),
      },
    },
  }),
}));

vi.mock("@/client/components/dictation-controls", () => ({
  DictationControls: ({ className }: { className?: string }) => (
    <button aria-label="Dictate" className={className} type="button" />
  ),
  DictationReadout: () => null,
  useCanDictate: () => true,
  useDictatedText: () => ({ phase: { kind: "idle" } }),
}));

afterEach(async () => {
  await page.viewport(1280, 900);
});

async function open({
  request = {},
  stuck = false,
}: {
  request?: Partial<FeedbackRequest>;
  stuck?: boolean;
} = {}) {
  rpc.stuck = stuck;
  const screen = await renderInBrowser(
    <Dialog open>
      <FeedbackDialogContent
        onClose={() => {}}
        onExitComplete={() => {}}
        request={{
          chatId: undefined,
          kind: "feedback",
          surface: "test",
          ...request,
        }}
      />
    </Dialog>,
  );
  if (!stuck) {
    await expect.element(screen.getByText("Diagnostics")).toBeVisible();
  }
  return screen;
}

describe("FeedbackDialogContent in a browser", () => {
  it("keeps Send in view while a long note grows the dialog", async () => {
    const screen = await open();
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Your note" }),
      "A line of what happened.\n".repeat(120),
    );

    const content = document
      .querySelector("[data-slot='dialog-content']")
      ?.getBoundingClientRect();
    const send = screen
      .getByRole("button", { name: "Send" })
      .element()
      .getBoundingClientRect();
    expect({
      inDialog: content !== undefined && send.bottom <= content.bottom,
      onScreen: send.bottom <= globalThis.innerHeight,
    }).toEqual({ inDialog: true, onScreen: true });
  });

  // A first-run session on a short window had the whole form scrolling, the
  // tags and what goes with the note sliding away with a long note.
  it("on a short window, scrolls only the note as it grows", async () => {
    await page.viewport(1280, 640);
    const screen = await open();
    const note = screen.getByRole("textbox", { name: "Your note" });
    await userEvent.fill(note, "A line of what happened.\n".repeat(120));

    const box = (selector: string) =>
      document.querySelector(selector)?.getBoundingClientRect();
    const body = document.querySelector("[data-slot='dialog-body']");
    const dialog = box("[data-slot='dialog-content']");
    const send = screen
      .getByRole("button", { name: "Send" })
      .element()
      .getBoundingClientRect();
    const dictate = screen
      .getByRole("button", { name: "Dictate" })
      .element()
      .getBoundingClientRect();
    const hint = screen
      .getByText("Add images, or paste or drop them here")
      .element()
      .getBoundingClientRect();
    const field = note.element();
    expect({
      bodyScrolls: body !== null && body.scrollHeight > body.clientHeight + 1,
      dictateBesideHint:
        dictate.top >= field.getBoundingClientRect().bottom &&
        Math.abs(
          (dictate.top + dictate.bottom) / 2 - (hint.top + hint.bottom) / 2,
        ) < 4,
      noteScrolls: field.scrollHeight > field.clientHeight,
      sendOnScreen:
        dialog !== undefined &&
        send.bottom <= dialog.bottom &&
        dialog.bottom <= globalThis.innerHeight,
    }).toEqual({
      bodyScrolls: false,
      dictateBesideHint: true,
      noteScrolls: true,
      sendOnScreen: true,
    });
  });

  // The window's smallest size, with the agent's write-up and an image: the
  // card's text keeps one line and the dialog fits without scrolling.
  it("at 900x520 fits a long write-up and an image without scrolling", async () => {
    await page.viewport(900, 520);
    const png = await (await fetch(PIXEL)).blob();
    const screen = await open({
      request: {
        pictures: [new File([png], "IMG_4127.png", { type: "image/png" })],
        writeup: {
          text: "What happened: a long account of the problem. ".repeat(40),
          title: "Flip through a reply’s images in one viewer",
        },
      },
    });
    await expect.element(screen.getByText("IMG_4127.png")).toBeVisible();
    const body = document.querySelector("[data-slot='dialog-body']");
    const dialog = document
      .querySelector("[data-slot='dialog-content']")
      ?.getBoundingClientRect();
    const send = screen
      .getByRole("button", { name: "Send" })
      .element()
      .getBoundingClientRect();
    const text = screen
      .getByText(/What happened: a long account/)
      .element()
      .getBoundingClientRect();
    expect({
      bodyScrolls: body !== null && body.scrollHeight > body.clientHeight + 1,
      oneLine: text.height < 20,
      sendOnScreen:
        dialog !== undefined &&
        send.bottom <= dialog.bottom &&
        dialog.bottom <= globalThis.innerHeight,
    }).toEqual({ bodyScrolls: false, oneLine: true, sendOnScreen: true });
  });

  // A chip's 1px ring is drawn outside its box, where the row's scroller clips.
  it("shows the chips' rings whole", async () => {
    const png = await (await fetch(PIXEL)).blob();
    const screen = await open({
      request: {
        pictures: [new File([png], "IMG_4127.png", { type: "image/png" })],
      },
    });
    await expect.element(screen.getByText("IMG_4127.png")).toBeVisible();
    const row = document.querySelector("[data-slot='feedback-chips']");
    const chips = [
      ...(row?.querySelectorAll("[data-slot='attached-chip']") ?? []),
    ];
    const bottom = row?.getBoundingClientRect().bottom ?? 0;
    expect(
      chips.map((chip) => bottom - chip.getBoundingClientRect().bottom >= 1),
    ).toEqual([true, true, true]);
  });

  it("leaves the dialog and its dim layer out of a screenshot of the app", async () => {
    const screen = await open();
    await screen.getByRole("button", { name: "Add to your feedback" }).click();
    await screen
      .getByRole("menuitem", { name: "Screenshot of the App" })
      .click();
    await expect.element(screen.getByText("Screenshot")).toBeVisible();
    expect(rpc.shown).toEqual(["hidden", "hidden"]);
    await expect
      .element(screen.getByRole("button", { name: "Send" }))
      .toBeVisible();
  });

  it("keeps the caret in the note when a tag is clicked", async () => {
    const screen = await open();
    await screen.getByRole("button", { name: "Polish" }).click();
    await userEvent.keyboard("The icons are blurry");
    await expect
      .element(screen.getByRole("textbox", { name: "Your note" }))
      .toHaveValue("The icons are blurry");
    await expect
      .element(screen.getByRole("button", { name: "Polish" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("lists the chat under its own name, whatever its size", async () => {
    const screen = await open();
    await expect.element(screen.getByText("A long chat")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Send" }))
      .toBeEnabled();
  });

  it("sends what it gathers when Send comes before the dialog has it", async () => {
    rpc.sendFeedback.mockClear();
    const screen = await open({ stuck: true });
    await screen.getByRole("button", { name: "Send" }).click();
    await vi.waitFor(() => {
      expect(rpc.sendFeedback).toHaveBeenCalled();
    });
    expect(
      rpc.sendFeedback.mock.calls[0]?.[0].items.map((each) => each.id),
    ).toEqual(["chat", "diagnostics"]);
  });
});
