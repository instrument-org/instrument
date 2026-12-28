import {
  ChipBody,
  INLINE_CHIP_CLASS_NAME,
  INLINE_CHIP_ICON_CLASS_NAME,
} from "@/client/components/inline-link";
import { renderInBrowser } from "@/tests/render-browser";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { type ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { ProjectMark } from "./project-mark";

/** A chip naming a project in a line of text, as the prompt box draws one. */
const inChip = (icon: ReactNode) => (
  <p className="text-sm">
    Plan the{" "}
    <span className={INLINE_CHIP_CLASS_NAME} data-testid="chip">
      <ChipBody icon={icon}>Kitchen remodel</ChipBody>
    </span>
  </p>
);

/** The props a chip's project mark is drawn with (`ProjectChipIcon`). */
const CHIP_MARK = { className: "size-3! rounded-[3px] text-[8px]" };

/** The size the letter's ink is measured at, scaled down to its own. */
const MEASURE_PX = 1000;

/**
 * The vertical middle of the letter's ink, in page px: its baseline (found
 * with a zero-height probe set on it) less the font's own measure of how far
 * the glyph rises above and falls below it. Measured at a large size, since
 * Linux Chromium rounds a glyph's ink bounds to whole pixels, half a pixel off
 * at a mark's 10px.
 */
function inkMiddle(letter: HTMLElement) {
  const probe = document.createElement("span");
  probe.style.cssText = "display:inline-block;width:0;height:0";
  letter.append(probe);
  const baseline = probe.getBoundingClientRect().bottom;
  probe.remove();
  const style = getComputedStyle(letter);
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.font = `${style.fontWeight} ${MEASURE_PX}px ${style.fontFamily}`;
  const ink = context.measureText(letter.textContent ?? "");
  const scale = Number.parseFloat(style.fontSize) / MEASURE_PX;
  return (
    baseline +
    ((ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2) * scale
  );
}

// Within a tenth of a pixel: the line box the letter would otherwise be
// centered by sits it up to half a pixel off, which a display at 1x rounds to
// a whole one, and in a chip's taller line two pixels low.
describe("a project's letter mark", () => {
  it.each([
    { name: "lg", props: { size: "lg" } },
    { name: "md", props: { size: "md" } },
    { name: "sm", props: { size: "sm" } },
    { name: "md plain, the prompt box chip", props: { plain: true } },
    {
      line: 24,
      name: "Projects page row's, under a tall line",
      props: { className: "size-8 rounded-lg text-base" },
    },
    { chip: true, name: "a mention's, in a line of text", props: CHIP_MARK },
    {
      name: "a chat row's",
      props: { className: "size-3.5 text-[10px]" },
    },
  ] as const)("centers its letter in the $name mark", async (each) => {
    await document.fonts.ready;
    const mark = (
      <ProjectMark {...each.props} project={{ name: "Kitchen remodel" }} />
    );
    const { container } = await renderInBrowser(
      "chip" in each ? (
        inChip(mark)
      ) : (
        <div
          style={{ lineHeight: "line" in each ? `${each.line}px` : undefined }}
        >
          {mark}
        </div>
      ),
    );
    const tile = container.querySelector<HTMLElement>(".project-tint");
    const letter = tile?.querySelector<HTMLElement>("span");
    if (!tile || !letter) throw new Error("no mark");
    await document.fonts.load(`600 ${getComputedStyle(letter).fontSize} Inter`);
    const box = tile.getBoundingClientRect();
    const offset = inkMiddle(letter) - (box.top + box.height / 2);
    expect(Math.abs(offset)).toBeLessThanOrEqual(0.1);
  });

  it("sits in a mention where an icon does", async () => {
    await document.fonts.ready;
    const iconTop = async (icon: ReactNode) => {
      const { container, unmount } = await renderInBrowser(inChip(icon));
      const chip = container.querySelector('[data-testid="chip"]');
      const slot = chip?.querySelector(".not-prose");
      if (!chip || !slot) throw new Error("no chip");
      const top =
        slot.getBoundingClientRect().top - chip.getBoundingClientRect().top;
      await unmount();
      return top;
    };
    const folder = await iconTop(
      <FolderSimpleIcon className={INLINE_CHIP_ICON_CLASS_NAME} />,
    );
    const mark = await iconTop(
      <ProjectMark {...CHIP_MARK} project={{ name: "Kitchen remodel" }} />,
    );
    expect(mark).toBe(folder);
  });
});

// The emoji's own line box, since each system's font draws the glyph at its
// own height in it. macOS moves it by the half pixel its font sits high.
describe("a project's emoji mark", () => {
  it.each(["size-4 text-[13px]", "size-9 text-[28px]"])(
    "centers its emoji with no tile at %s",
    async (className) => {
      const { container } = await renderInBrowser(
        <ProjectMark className={className} plain project={{ emoji: "🎮" }} />,
      );
      const box = container.querySelector(".project-tint");
      const emoji = box?.querySelector("span");
      if (!box || !emoji) throw new Error("no mark");
      const middle = (element: Element) => {
        const { height, top } = element.getBoundingClientRect();
        return top + height / 2;
      };
      expect(Math.abs(middle(emoji) - middle(box))).toBeLessThanOrEqual(0.5);
    },
  );
});
