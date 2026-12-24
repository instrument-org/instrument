import { zoomAtom } from "@/client/atoms/zoom";
import { AskButton } from "@/client/components/document-viewers/ask-selection";
import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import { renderInBrowser } from "@/tests/render-browser";
import { createStore } from "jotai";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { AskPopover } from "./ask-popover";

const REFERENCE = new DOMRect(1000, 200, 0, 20);
const reference = { getBoundingClientRect: () => REFERENCE };

function atZoom(zoom: number) {
  const store = createStore();
  store.set(zoomAtom, zoom);
  return { store };
}

it("draws the comment card at the app's zoom, under its place and inside the window", async () => {
  await renderInBrowser(
    <AskPopover
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
      reference={reference}
      target="line 4"
    />,
    atZoom(2),
  );
  const field = page.getByRole("textbox", { name: "What should change?" });
  await expect.element(field).toBeVisible();
  await expect.element(field).toHaveFocus();
  const card = field.element().closest("form")?.getBoundingClientRect();
  // `w-80`, twice the size.
  expect(card?.width).toBe(640);
  expect(card?.top).toBe(REFERENCE.bottom + 8);
  // Too wide to start at its place, it ends there.
  expect(card?.right).toBe(REFERENCE.right);
});

it("draws the Comment button at the app's zoom, over its place", async () => {
  await renderInBrowser(
    <AskButton onAsk={vi.fn()} reference={reference} />,
    atZoom(2),
  );
  const button = page.getByRole("button", { name: "Comment" });
  await expect.element(button).toBeVisible();
  const box = button.element().getBoundingClientRect();
  // `h-7`, twice the size, in a card with 4px of padding, 8px over the place.
  expect(box.height).toBe(56);
  expect(box.bottom).toBe(REFERENCE.top - 8 - 8);
});

it("takes the comment card and button off with their tab, and keeps what was typed", async () => {
  const inTab = (isActive: boolean) => (
    <ActiveTabProvider isActive={isActive}>
      <AskPopover
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
        reference={reference}
        target="line 4"
      />
      <AskButton onAsk={vi.fn()} reference={reference} />
    </ActiveTabProvider>
  );
  const { rerender } = await renderInBrowser(inTab(true));
  const field = page.getByRole("textbox", { name: "What should change?" });
  const button = page.getByRole("button", { exact: true, name: "Comment" });
  await field.fill("Say when");
  await expect.element(button.first()).toBeVisible();

  await rerender(inTab(false));
  await expect.element(field).not.toBeInTheDocument();
  await expect.element(button.first()).not.toBeInTheDocument();

  await rerender(inTab(true));
  await expect.element(field).toBeVisible();
  await expect.element(field).toHaveValue("Say when");
  await expect.element(field).toHaveFocus();
});
