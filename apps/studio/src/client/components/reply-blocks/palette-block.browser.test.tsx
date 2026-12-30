import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Markdown } from "../markdown";

// The colors are read by the browser's own CSS parser and canvas, which only
// a real browser has.

const PROSE = "prose prose-custom font-sans text-sm/relaxed dark:prose-invert";

const render = (markdown: string) =>
  renderInBrowser(
    <div className={PROSE}>
      <Markdown markdown={markdown} />
    </div>,
  );

describe("a color in a code span", () => {
  it("opens its card with the color in each notation", async () => {
    await render("The links are `oklch(0.546 0.215 262.9)` and `#GG0000`.");
    expect(page.getByRole("button", { name: "Show #GG0000" }).query()).toBe(
      null,
    );
    await userEvent.click(
      page.getByRole("button", { name: "Show oklch(0.546 0.215 262.9)" }),
    );
    await expect
      .element(page.getByRole("button", { name: "Copy #2563EB" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Copy rgb(37 99 235)" }))
      .toBeVisible();
  });

  it("keeps a see-through color's alpha", async () => {
    await render("The overlay is `rgb(37 99 235 / 0.5)`.");
    await userEvent.click(page.getByRole("button", { name: /^Show / }));
    await expect
      .element(page.getByRole("button", { name: "Copy #2563EB80" }))
      .toBeVisible();
  });
});

describe("a palette block", () => {
  it("draws its colors, rates its pairs and keeps what it can't read", async () => {
    await render(
      [
        "```palette",
        "Primary: #2563EB (buttons and links)",
        "`--ink`: #0F172A (**body** text)",
        "Labels: #94A3B8 on #FFFFFF",
        "Accent: #ZZZ",
        "```",
      ].join("\n"),
    );
    await expect.element(page.getByText("buttons and links")).toBeVisible();
    await expect
      .element(page.getByText("--ink", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("body text")).toBeVisible();
    await expect.element(page.getByText("2.56:1 · Fails")).toBeVisible();
    await expect.element(page.getByText("Accent: #ZZZ")).toBeVisible();
  });
});
