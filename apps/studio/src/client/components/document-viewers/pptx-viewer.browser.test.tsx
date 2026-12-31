import { editedZip } from "@/tests/edited-zip";
import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import deckUrl from "../../../tests/fixtures/thirty-slides.pptx?url";
import { PptxViewer } from "./pptx-viewer";
// The question here is which of three stylesheets wins, so all three are loaded
// exactly as the app loads them and the answers are read off the cascade.
import "@extend-ai/react-pptx/styles.css";

import "./pptx-viewer.css";

// The library's own palette, which nothing in Studio's theme should resolve to.
const PAPER = "rgb(248, 245, 238)";
const STAGE = "rgb(216, 210, 200)";

const TRANSPARENT = "rgba(0, 0, 0, 0)";

const styleOf = (container: Element, selector: string) => {
  const element = container.querySelector(selector);
  if (!element) {
    throw new Error(`${selector} did not render`);
  }
  return getComputedStyle(element);
};

describe("pptx viewer theming", () => {
  it("leaves the library's own chrome in place where the viewer's class is absent", async () => {
    const { container } = await render(
      <div className="rpv-root">
        <div className="rpv-stage" />
      </div>,
    );

    // Establishes that the library stylesheet is live in this document, so the
    // assertions below are about the override rather than about a sheet that
    // never loaded.
    expect(styleOf(container, ".rpv-root").borderTopWidth).toBe("1px");
    expect(styleOf(container, ".rpv-root").backgroundColor).toBe(PAPER);
    expect(styleOf(container, ".rpv-stage").backgroundColor).toBe(STAGE);
  });

  it("drops the border and the fixed palette under the viewer's class", async () => {
    const { container } = await render(
      <div className="pptx-viewer rpv-root">
        <div className="rpv-stage" />
        <div className="rpv-status" />
      </div>,
    );

    expect(styleOf(container, ".rpv-root").borderTopWidth).toBe("0px");
    expect(styleOf(container, ".rpv-root").backgroundColor).not.toBe(PAPER);
    expect(styleOf(container, ".rpv-stage").backgroundColor).toBe(TRANSPARENT);
    // The overlay covers a slide that may still be on screen, so unlike the
    // stage it stays opaque.
    expect(styleOf(container, ".rpv-status").backgroundColor).not.toBe(STAGE);
    expect(styleOf(container, ".rpv-status").backgroundColor).not.toBe(
      TRANSPARENT,
    );
  });
});

it("lands a search on its slide, drawn, after a resize partway down", async () => {
  const { getByRole, getByTestId } = await renderInBrowser(
    <div
      data-testid="panel"
      style={{ height: 500, overflow: "hidden", width: 700 }}
    >
      <PptxViewer filename="thirty-slides.pptx" url={deckUrl} />
    </div>,
  );
  const slides = () => document.querySelectorAll("[data-rpv-list-item]");
  const drawnAtTop = (slide: number) => {
    const item = slides()[slide - 1];
    const viewport = getByTestId("pptx-viewport").element();
    const top =
      (item?.getBoundingClientRect().top ?? Number.NaN) -
      viewport.getBoundingClientRect().top;
    return (
      Math.abs(top) < 100 && !!item?.querySelector("[data-rpv-slide-index]")
    );
  };
  // Reading the deck is slow while other files' tests run beside this one.
  await expect.poll(() => slides().length, { timeout: 10_000 }).toBe(30);
  const search = getByRole("textbox", { name: "Search" });
  await userEvent.fill(search, "Slide 15");
  await expect.poll(() => drawnAtTop(15), { timeout: 5000 }).toBe(true);

  const widthBefore = slides()[0]?.getBoundingClientRect().width ?? 0;
  const panel = getByTestId("panel").element();
  if (panel instanceof HTMLElement) {
    panel.style.width = "600px";
  }
  await expect
    .poll(() => slides()[0]?.getBoundingClientRect().width)
    .toBeLessThan(widthBefore);
  await userEvent.fill(search, "Slide 28");
  await expect.poll(() => drawnAtTop(28), { timeout: 5000 }).toBe(true);
});

const deckOnScreen = async (url: string) => {
  const screen = await renderInBrowser(
    <div style={{ height: 500, overflow: "hidden", width: 700 }}>
      <PptxViewer filename="slides.pptx" url={url} />
    </div>,
  );
  await expect
    .poll(() => document.querySelectorAll("[data-rpv-list-item]").length, {
      timeout: 10_000,
    })
    .toBe(30);
  return screen;
};

it("plays a deck from the slide on screen, past a hidden one, and goes back to the slide it ended on", async () => {
  const screen = await deckOnScreen(
    await editedZip(deckUrl, "ppt/slides/slide2.xml", (xml) =>
      xml.replace("<p:sld ", '<p:sld show="0" '),
    ),
  );
  await userEvent.click(screen.getByRole("button", { name: "Play slideshow" }));
  const show = screen.getByRole("dialog", { name: "Slideshow" });
  const shown = () =>
    [...show.element().querySelectorAll("[data-slideshow-slide]")]
      .filter((slide) => getComputedStyle(slide).visibility === "visible")
      .map((slide) => slide.textContent);
  await expect.poll(() => document.fullscreenElement).toBe(show.element());
  await expect.poll(shown).toEqual([expect.stringContaining("Slide 1")]);

  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(shown).toEqual([expect.stringContaining("Slide 3")]);
  await userEvent.keyboard("{PageDown}");
  await expect.poll(shown).toEqual([expect.stringContaining("Slide 4")]);

  await document.exitFullscreen();
  await expect.element(show).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("textbox", { name: "Current slide" }))
    .toHaveValue("4");
});
