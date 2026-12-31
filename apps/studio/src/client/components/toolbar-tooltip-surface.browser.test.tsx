import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  type SharedTooltipLook,
  ToolbarTooltipProvider,
  useSharedTooltipGround,
  useSharedTooltips,
  useSharedTooltipTrigger,
} from "@/client/components/toolbar-tooltip-surface";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { Slot } from "@radix-ui/react-slot";
import { useEffect, useId, useState } from "react";
import { pageTyped } from "@/client/lib/typing";
import { settled } from "@/tests/render-count";
import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

async function renderRow() {
  await renderInBrowser(
    <ToolbarTooltipProvider>
      <div className="flex gap-1 p-10">
        <ToolbarTooltip chord="back">
          <button className="size-7" type="button" />
        </ToolbarTooltip>
        <ToolbarTooltip chord="forward">
          <button className="size-7" type="button" />
        </ToolbarTooltip>
      </div>
      <div className="mt-40 flex p-10">
        <ToolbarTooltip label="Below">
          <button className="size-7" type="button" />
        </ToolbarTooltip>
      </div>
    </ToolbarTooltipProvider>,
  );
  return {
    back: page.getByRole("button", { name: "Back" }),
    below: page.getByRole("button", { name: "Below" }),
    forward: page.getByRole("button", { name: "Forward" }),
    tooltip: page.getByRole("tooltip"),
  };
}

/** The positioned box around the tooltip, which carries the slide. */
const slideOf = (tooltip: Element) => {
  const box = tooltip.parentElement;
  if (!box) {
    throw new Error("tooltip has no positioned box");
  }
  return box.style.transition;
};

const CARD: SharedTooltipLook = {
  align: "start",
  className: "rounded-xl border",
  delay: 300,
  kind: "card",
};

/** A tab-like control whose card stands from its left edge. */
function Card({ delay = CARD.delay, name }: { delay?: number; name: string }) {
  const trigger = useSharedTooltipTrigger(useSharedTooltips(), useId(), {
    content: <div className="w-60 p-2">{name} card</div>,
    look: { ...CARD, delay },
  });
  return (
    <Slot {...trigger}>
      <button aria-label={name} className="ml-20 size-7" type="button" />
    </Slot>
  );
}

describe("ToolbarTooltipProvider", () => {
  it("slides one tooltip from a control to its neighbor", async () => {
    const { back, forward, tooltip } = await renderRow();

    await userEvent.hover(back);
    await expect.element(tooltip).toMatchTextContent("Back");
    const first = tooltip.element();
    expect(slideOf(first)).toBe("");

    await userEvent.hover(forward);
    await expect.element(tooltip).toMatchTextContent("Forward");
    expect(tooltip.element()).toBe(first);
    expect(slideOf(first)).toContain("transform");
  });

  it("moves without sliding to a control on another line", async () => {
    const { back, below, tooltip } = await renderRow();

    await userEvent.hover(back);
    await expect.element(tooltip).toMatchTextContent("Back");
    await userEvent.hover(below);
    await expect.element(tooltip).toMatchTextContent("Below");
    expect(slideOf(tooltip.element())).toBe("");
  });

  // The toolbar sits over the browser's page, whose guest sends the document
  // no moves once the pointer is in it.
  it("goes when the pointer leaves with no move after it", async () => {
    const { back, tooltip } = await renderRow();

    await userEvent.hover(back);
    await expect.element(tooltip).toBeInTheDocument();
    back
      .element()
      .dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, relatedTarget: null }),
      );

    await expect.element(tooltip).not.toBeInTheDocument();
  });

  it("goes on a press and stays gone while the pointer stays", async () => {
    const { back, tooltip } = await renderRow();

    await userEvent.hover(back);
    await expect.element(tooltip).toBeInTheDocument();
    await userEvent.click(back);
    await userEvent.hover(back, { position: { x: 2, y: 2 } });

    await expect.element(tooltip).not.toBeInTheDocument();
  });

  it("stands a card from its control's left edge and slides it to the next", async () => {
    await renderInBrowser(
      <ToolbarTooltipProvider>
        <div className="flex">
          <Card name="One" />
          <Card name="Two" />
          <ToolbarTooltip chord="back">
            <button className="size-7" type="button" />
          </ToolbarTooltip>
        </div>
      </ToolbarTooltipProvider>,
    );
    const tooltip = page.getByRole("tooltip");
    const two = page.getByRole("button", { name: "Two" });

    await userEvent.hover(page.getByRole("button", { name: "One" }));
    await expect.element(tooltip).toMatchTextContent("One card");
    await userEvent.hover(two);
    await expect.element(tooltip).toMatchTextContent("Two card");
    expect(slideOf(tooltip.element())).toContain("transform");
    // Read once the slide has settled.
    await expect
      .poll(() => tooltip.element().getBoundingClientRect().left)
      .toBeCloseTo(two.element().getBoundingClientRect().left, 0);

    // Another kind of tooltip on the same line takes over in place.
    await userEvent.hover(page.getByRole("button", { name: "Back" }));
    await expect.element(tooltip).toMatchTextContent("Back");
    expect(slideOf(tooltip.element())).toBe("");
  });

  describe("while the person types", () => {
    /** Cards due at once, so one that is coming back is up within the frames `settled` takes. */
    async function renderCards() {
      await renderInBrowser(
        <ToolbarTooltipProvider>
          <div className="flex">
            <Card delay={0} name="One" />
            <Card delay={0} name="Two" />
          </div>
        </ToolbarTooltipProvider>,
      );
      return {
        one: page.getByRole("button", { name: "One" }),
        tooltip: page.getByRole("tooltip"),
        two: page.getByRole("button", { name: "Two" }),
      };
    }

    it.each([
      ["in the window", () => userEvent.keyboard("a")],
      [
        "in the window with no key, as dictation does",
        () =>
          Promise.resolve(
            document.body.dispatchEvent(
              new InputEvent("beforeinput", { bubbles: true, data: "a" }),
            ),
          ),
      ],
      [
        "in a page, whose keys main reports",
        () => {
          pageTyped();
          return Promise.resolve();
        },
      ],
    ])(
      "goes %s, and stays away until the pointer comes to a control again",
      async (_where, type) => {
        const { one, tooltip, two } = await renderCards();
        await userEvent.hover(one, { position: { x: 4, y: 4 } });
        await expect.element(tooltip).toMatchTextContent("One card");

        await type();
        await expect.element(tooltip).not.toBeInTheDocument();
        // A pointer jogged where it rests.
        await userEvent.hover(one, { position: { x: 12, y: 12 } });
        await settled();
        expect(tooltip.query()).toBeNull();

        await userEvent.hover(two);
        await expect.element(tooltip).toMatchTextContent("Two card");
        await userEvent.hover(one);
        await expect.element(tooltip).toMatchTextContent("One card");
      },
    );

    it("stays through modifiers held alone, as for a screenshot", async () => {
      const { one, tooltip } = await renderCards();
      await userEvent.hover(one);
      await expect.element(tooltip).toMatchTextContent("One card");
      await userEvent.keyboard("{Meta>}{Shift>}");
      await settled();
      expect(tooltip.query()).not.toBeNull();
      await userEvent.keyboard("{/Shift}{/Meta}");
    });

    it("leaves up one the keyboard brought up", async () => {
      const { tooltip } = await renderCards();
      await userEvent.tab();
      await expect.element(tooltip).toMatchTextContent("One card");
      await userEvent.keyboard("a");
      await settled();
      expect(tooltip.query()).not.toBeNull();
    });
  });

  describe("beside a list's rows", () => {
    const ROW: SharedTooltipLook = { ...CARD, kind: "row", side: "right" };

    function Row({ delay, name }: { delay: number; name: string }) {
      const trigger = useSharedTooltipTrigger(useSharedTooltips(), useId(), {
        content: <div className="w-40 p-2">{name} picture</div>,
        look: { ...ROW, delay },
      });
      return (
        <Slot {...trigger}>
          <div aria-label={name} className="h-8 w-40" role="button" />
        </Slot>
      );
    }

    function List() {
      const ground = useSharedTooltipGround(useSharedTooltips());
      return (
        <div className="flex w-40 flex-col" {...ground}>
          <Row delay={300} name="One" />
          <Row delay={300} name="Two" />
          <div aria-label="Heading" className="h-24" role="heading" />
          {/* Its delay outlasts the test, so it shows only while warm. */}
          <Row delay={60_000} name="Three" />
        </div>
      );
    }

    it("stands beside a row and slides down to the next", async () => {
      await renderInBrowser(
        <ToolbarTooltipProvider>
          <List />
        </ToolbarTooltipProvider>,
      );
      const tooltip = page.getByRole("tooltip");
      const two = page.getByRole("button", { name: "Two" });

      await userEvent.hover(page.getByRole("button", { name: "One" }));
      await expect.element(tooltip).toMatchTextContent("One picture");
      await userEvent.hover(two);
      await expect.element(tooltip).toMatchTextContent("Two picture");
      expect(slideOf(tooltip.element())).toContain("transform");
      const row = two.element().getBoundingClientRect();
      await expect
        .poll(() => tooltip.element().getBoundingClientRect().top)
        .toBeCloseTo(row.top, 0);
      expect(tooltip.element().getBoundingClientRect().left).toBeGreaterThan(
        row.right,
      );
    });

    it("shows nothing for the rows around an open right-click menu", async () => {
      await renderInBrowser(
        <ToolbarTooltipProvider>
          <ContextMenu modal={false}>
            <ContextMenuTrigger asChild>
              <div>
                <Row delay={0} name="One" />
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem>Close</ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          <Row delay={0} name="Two" />
        </ToolbarTooltipProvider>,
      );
      const tooltip = page.getByRole("tooltip");
      const one = page.getByRole("button", { name: "One" });
      const menu = page.getByRole("menu");

      await userEvent.click(one, {
        button: "right",
        position: { x: 150, y: 4 },
      });
      await expect.element(menu).toBeVisible();
      await userEvent.hover(page.getByRole("menuitem", { name: "Close" }));
      await userEvent.hover(one, { position: { x: 10, y: 10 } });
      // A tooltip due at once is up within the frames this takes.
      await settled();
      expect(tooltip.query()).toBeNull();

      await userEvent.keyboard("{Escape}");
      await expect.element(menu).not.toBeInTheDocument();
      await userEvent.hover(page.getByRole("button", { name: "Two" }));
      await expect.element(tooltip).toMatchTextContent("Two picture");
    });

    // A picture not yet loaded measures nothing tall when the card is placed.
    it("stays inside the window when what it shows grows after it is placed", async () => {
      function Grows() {
        const [isTall, setIsTall] = useState(false);
        useEffect(() => {
          const timer = window.setTimeout(() => {
            setIsTall(true);
          }, 50);
          return () => {
            window.clearTimeout(timer);
          };
        }, []);
        return <div className={isTall ? "h-60 w-40" : "h-2 w-40"} />;
      }
      function LowRow() {
        const trigger = useSharedTooltipTrigger(useSharedTooltips(), useId(), {
          content: <Grows />,
          look: { ...ROW, delay: 0 },
        });
        return (
          <Slot {...trigger}>
            <div
              aria-label="Low"
              className="fixed bottom-4 left-0 h-8 w-40"
              role="button"
            />
          </Slot>
        );
      }
      await renderInBrowser(
        <ToolbarTooltipProvider>
          <LowRow />
        </ToolbarTooltipProvider>,
      );
      const tooltip = page.getByRole("tooltip");

      await userEvent.hover(page.getByRole("button", { name: "Low" }));
      await expect.element(tooltip).toBeInTheDocument();

      await expect
        .poll(() => tooltip.element().getBoundingClientRect().height)
        .toBeGreaterThan(200);
      await expect
        .poll(() => tooltip.element().getBoundingClientRect().bottom)
        .toBeLessThanOrEqual(window.innerHeight);
    });

    it("keeps the next row quick while the pointer moves over ground with nothing to show", async () => {
      await renderInBrowser(
        <ToolbarTooltipProvider>
          <List />
        </ToolbarTooltipProvider>,
      );
      const tooltip = page.getByRole("tooltip");
      const heading = page.getByRole("heading", { name: "Heading" });

      await userEvent.hover(page.getByRole("button", { name: "Two" }));
      await expect.element(tooltip).toMatchTextContent("Two picture");
      // The warm spell reads `Date.now()`, held still from before the tooltip
      // goes and moved on only here, so it runs from its going however long
      // the browser takes. Not Vitest's fake timers: Vitest moves those on by
      // the real time each hover and each poll takes.
      let now = Date.now();
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
      try {
        await userEvent.hover(heading, { position: { x: 10, y: 10 } });
        await expect.element(tooltip).not.toBeInTheDocument();
        await userEvent.hover(heading, { position: { x: 10, y: 30 } });
        // Longer than the warm spell in all, but never that long between moves.
        for (const y of [50, 70, 90]) {
          now += 200;
          await userEvent.hover(heading, { position: { x: 10, y } });
        }
        await userEvent.hover(page.getByRole("button", { name: "Three" }));
      } finally {
        clock.mockRestore();
      }

      await expect.element(tooltip).toMatchTextContent("Three picture");
    });
  });
});
