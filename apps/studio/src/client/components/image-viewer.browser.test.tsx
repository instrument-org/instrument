import { commandTarget } from "@/client/lib/keyboard-place";
import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { pictureHoldingKeyboard } from "@/client/lib/picture-keys";

vi.mock("@/client/lib/file-actions", () => ({
  copyFile: vi.fn(async () => undefined),
}));
const { copyFile } = await import("@/client/lib/file-actions");

import { ImageViewer } from "./image-viewer";
import { type PictureSteps, PictureStepsContext } from "./picture-steps";

const IMAGE_W = 2000;
const IMAGE_H = 1200;
const LARGE = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_W}" height="${IMAGE_H}"><rect width="100%" height="100%" fill="red"/></svg>`)}`;

function Viewer({
  height = 300,
  hostPath,
  steps = null,
  url = LARGE,
  width = 400,
}: {
  height?: number;
  hostPath?: string;
  steps?: null | PictureSteps;
  url?: string;
  width?: number;
}) {
  return (
    <div>
      <div data-testid="pane" style={{ height, width }}>
        <PictureStepsContext value={steps}>
          <ImageViewer
            file={{
              filename: "large.svg",
              url,
              ...(hostPath ? { hostPath } : {}),
            }}
            onError={() => {
              throw new Error("the image should load");
            }}
          />
        </PictureStepsContext>
      </div>
    </div>
  );
}

/** An arrow pressed wherever the keyboard is; whether something answered it. */
function pressArrow(key: "ArrowLeft" | "ArrowRight") {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event.defaultPrevented;
}

function wheel(target: Element, init: WheelEventInit) {
  target.dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }),
  );
}

// A trackpad pinch to `factor` times the scale, as Chromium sends one: a run of
// ctrl+wheel events whose deltaY adds up to -100 * ln(factor).
function pinch(target: Element, factor: number, init: WheelEventInit = {}) {
  const total = -100 * Math.log(factor);
  const count = Math.ceil(Math.abs(total) / 10);
  for (let step = 0; step < count; step++) {
    wheel(target, { ...init, ctrlKey: true, deltaY: total / count });
  }
}

const transformOf = (image: Element) =>
  image.parentElement?.style.transform ?? "";
const scaleOf = (image: Element) =>
  Number(/scale\(([\d.]+)\)/.exec(transformOf(image))?.[1] ?? 1);

/** A zoom chord as the window sends it (`commandTarget`); whether something answered it. */
function zoomChord(chord: "zoomIn" | "zoomOut" | "zoomReset") {
  const zoom = commandTarget("zoom")?.zoom;
  zoom?.(chord);
  return zoom !== undefined;
}

describe("ImageViewer", () => {
  describe("one of a set of pictures", () => {
    it("counts the set in its bar and steps with the bar's arrows, which stop at the ends", async () => {
      const next = vi.fn();
      const screen = await renderInBrowser(
        <Viewer
          steps={{ at: 9, count: 9, previous: () => {}, next: undefined }}
        />,
      );
      await expect.element(screen.getByText("9 of 9")).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Next picture" }))
        .toBeDisabled();
      await screen.rerender(<Viewer steps={{ at: 3, count: 9, next }} />);
      await expect
        .element(screen.getByRole("button", { name: "Previous picture" }))
        .toBeDisabled();
      await screen.getByRole("button", { name: "Next picture" }).click();
      expect(next).toHaveBeenCalledOnce();
    });

    it("steps with ← and → while it fits and has the keyboard, and pans with them zoomed in", async () => {
      const next = vi.fn();
      const previous = vi.fn();
      const screen = await renderInBrowser(
        <Viewer steps={{ at: 3, count: 9, next, previous }} />,
      );
      await expect
        .element(screen.getByRole("button", { name: "Zoom: Fit" }))
        .toBeVisible();
      const image = screen.getByRole("img").element();
      const pane = image.closest("[data-picture-keys]");
      if (!(pane instanceof HTMLElement)) {
        throw new Error("the picture should be in a pane");
      }
      expect(pressArrow("ArrowRight")).toBe(false);
      expect(next).not.toHaveBeenCalled();

      pane.focus();
      expect(pressArrow("ArrowRight")).toBe(true);
      expect(pressArrow("ArrowLeft")).toBe(true);
      expect(next).toHaveBeenCalledOnce();
      expect(previous).toHaveBeenCalledOnce();

      pinch(image, 3, { clientX: 20, clientY: 20 });
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBeGreaterThan(2);
      });
      const before = transformOf(image);
      expect(pressArrow("ArrowRight")).toBe(true);
      expect(next).toHaveBeenCalledOnce();
      expect(transformOf(image)).not.toBe(before);
    });

    it("steps with ← and → while the file's frame around it has the keyboard, as when it opens", async () => {
      const next = vi.fn();
      const screen = await renderInBrowser(
        <div data-testid="frame" tabIndex={-1}>
          <Viewer steps={{ at: 3, count: 9, next }} />
        </div>,
      );
      await expect
        .element(screen.getByRole("button", { name: "Zoom: Fit" }))
        .toBeVisible();
      const frame = screen.getByTestId("frame").element();
      if (!(frame instanceof HTMLElement)) {
        throw new Error("the frame should be an element");
      }
      frame.focus();
      expect(pressArrow("ArrowRight")).toBe(true);
      expect(next).toHaveBeenCalledOnce();
    });

    it("fits its bar in the narrowest side, and keeps the next arrow in place as the count grows", async () => {
      const step = () => {};
      const at = (place: number) => (
        <Viewer
          steps={{ at: place, count: 12, next: step, previous: step }}
          width={320}
        />
      );
      const screen = await renderInBrowser(at(9));
      const zoom = screen.getByRole("button", { name: "Zoom: Fit" });
      await expect.element(zoom).toBeVisible();
      const pane = screen.getByTestId("pane").element().getBoundingClientRect();
      expect(zoom.element().getBoundingClientRect().right).toBeLessThanOrEqual(
        pane.right,
      );
      const next = screen.getByRole("button", { name: "Next picture" });
      const before = next.element().getBoundingClientRect().left;
      await screen.rerender(at(10));
      await expect.element(screen.getByText("10 of 12")).toBeVisible();
      expect(next.element().getBoundingClientRect().left).toBe(before);
    });

    it("hands the keyboard to the picture it steps to, drawn afresh, only when it had it", async () => {
      function Stepping() {
        const [at, setAt] = useState(1);
        // A step draws the next picture afresh, as the Files screen does.
        return (
          <Viewer
            key={at}
            steps={{ at, count: 9, next: () => setAt((was) => was + 1) }}
          />
        );
      }
      const screen = await renderInBrowser(<Stepping />);
      const pane = () =>
        screen
          .getByTestId("pane")
          .element()
          .querySelector<HTMLElement>("[data-keyboard-home]");
      await expect.element(screen.getByText("1 of 9")).toBeVisible();
      pane()?.focus();
      expect(pressArrow("ArrowRight")).toBe(true);
      await expect.element(screen.getByText("2 of 9")).toBeVisible();
      expect(document.activeElement).toBe(pane());

      pane()?.blur();
      await screen.getByRole("button", { name: "Next picture" }).click();
      await expect.element(screen.getByText("3 of 9")).toBeVisible();
      expect(document.activeElement).not.toBe(pane());
    });
  });

  it("copies the picture's file on Copy while it has the keyboard, and words selected as words", async () => {
    const screen = await renderInBrowser(
      <div>
        <p>Some words</p>
        <Viewer hostPath="/w/large.svg" />
      </div>,
    );
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const pane = screen
      .getByRole("img")
      .element()
      .closest("[data-picture-keys]");
    if (!(pane instanceof HTMLElement)) {
      throw new Error("the picture should be in a pane");
    }
    const copy = () => {
      const event = new ClipboardEvent("copy", {
        bubbles: true,
        cancelable: true,
      });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    };
    pane.focus();
    expect(copy()).toBe(true);
    expect(copyFile).toHaveBeenCalledExactlyOnceWith({
      filename: "large.svg",
      hostPath: "/w/large.svg",
      url: LARGE,
    });

    const words = screen.getByText("Some words").element();
    window.getSelection()?.selectAllChildren(words);
    pane.focus();
    expect(copy()).toBe(false);
    expect(copyFile).toHaveBeenCalledOnce();
  });

  it("puts its zoom in a bar under the picture and nothing over it", async () => {
    const screen = await renderInBrowser(<Viewer />);
    const trigger = screen.getByRole("button", { name: "Zoom: Fit" });
    await expect.element(trigger).toBeVisible();
    const image = screen.getByRole("img").element().getBoundingClientRect();
    for (const control of [
      trigger.element(),
      screen.getByRole("slider", { name: "Zoom" }).element(),
      screen.getByRole("button", { name: "Zoom in" }).element(),
    ]) {
      expect(control.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        image.bottom,
      );
    }
    // How far in a picture at Fit is, rather than the word.
    await expect.element(trigger).toMatchTextContent(/^\d+%$/);
  });

  it("shows the size line whole, keeping the last picture's while stepping", async () => {
    const svg = (width: number) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"/>`)}`;
    const first = svg(20);
    const second = svg(30);
    // The file's bytes come a little after its picture, as the file channel's can.
    const realFetch = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url !== first && url !== second) {
          return realFetch(input, init);
        }
        await new Promise((resolve) => setTimeout(resolve, 80));
        return new Response(new Uint8Array(16), {
          headers: {
            "Content-Range": `bytes 0-15/${url === first ? 1000 : 2000}`,
          },
          status: 206,
        });
      });
    try {
      const screen = await renderInBrowser(
        <Viewer hostPath="/a.svg" key={first} url={first} />,
      );
      const line = () =>
        screen.getByTestId("pane").element().querySelector("span.tabular-nums");
      await vi.waitFor(() => {
        expect(line()?.textContent).toMatch(/^20 × 10 · /);
      });
      const seen: string[] = [];
      const observer = new MutationObserver(() => {
        seen.push(line()?.textContent ?? "");
      });
      // The step remounts the pane, so the watch is on what holds it.
      observer.observe(document.body, {
        characterData: true,
        childList: true,
        subtree: true,
      });
      await screen.rerender(
        <Viewer hostPath="/b.svg" key={second} url={second} />,
      );
      await vi.waitFor(() => {
        expect(line()?.textContent).toMatch(/^30 × 10 · /);
      });
      observer.disconnect();
      for (const text of seen) {
        expect(text).toMatch(/^(20|30) × 10 · \S/);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the element that drew the last picture on screen until its own is ready", async () => {
    const svg = (width: number) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100"><rect width="100%" height="100%" fill="red"/></svg>`)}`;
    const first = svg(120);
    const second = svg(130);
    const screen = await renderInBrowser(<Viewer key={first} url={first} />);
    const image = screen.getByRole("img").element();
    // Its own picture, faded in once loaded.
    await vi.waitFor(() => {
      const { opacity, visibility } = getComputedStyle(image);
      expect({ opacity, visibility }).toEqual({
        opacity: "1",
        visibility: "visible",
      });
    });
    const kept: boolean[] = [];
    const observer = new MutationObserver(() => {
      kept.push(image.isConnected && image.getBoundingClientRect().width > 0);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    await screen.rerender(<Viewer key={second} url={second} />);
    await vi.waitFor(() => {
      expect(image.isConnected).toBe(false);
    });
    observer.disconnect();
    // The step itself, which took the first viewer down.
    expect(kept[0]).toBe(true);
  });

  it("offers Actual Size again when the file comes back larger", async () => {
    const small = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="100%" height="100%" fill="red"/></svg>`)}`;
    const screen = await renderInBrowser(<Viewer url={small} />);
    const trigger = screen.getByRole("button", { name: "Zoom: Fit" });
    await expect.element(trigger).toBeVisible();

    await trigger.click();
    await expect
      .element(screen.getByRole("menuitemcheckbox", { name: "Actual Size" }))
      .toHaveAttribute("aria-disabled", "true");
    await screen.rerender(<Viewer url={LARGE} />);
    await expect
      .element(screen.getByRole("menuitemcheckbox", { name: "Actual Size" }))
      .not.toHaveAttribute("aria-disabled", "true");
  });

  it("zooms on a pinch and moves on a scroll, stopping at the picture's edge", async () => {
    const screen = await renderInBrowser(<Viewer />);
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const image = screen.getByRole("img").element();

    // At fit there is nowhere to move, so a scroll leaves the picture alone.
    wheel(image, { deltaY: 100 });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(scaleOf(image)).toBe(1);
    // A magnifier while a click would zoom in, an open hand once it can move.
    expect(globalThis.getComputedStyle(image).cursor).toBe("zoom-in");

    pinch(image, 2);
    await vi.waitFor(() => {
      expect(scaleOf(image)).toBeGreaterThan(1.5);
    });
    const zoomed = scaleOf(image);
    await vi.waitFor(() => {
      expect(globalThis.getComputedStyle(image).cursor).toBe("grab");
    });
    await expect
      .element(screen.getByRole("button", { name: /^Zoom: \d+%$/ }))
      .toBeVisible();

    const before = transformOf(image);
    wheel(image, { deltaX: 40, deltaY: 30 });
    await vi.waitFor(() => {
      expect(transformOf(image)).not.toBe(before);
    });
    expect(scaleOf(image)).toBe(zoomed);

    // Far past the edge: the picture stops with its corner on the viewport's.
    wheel(image, { deltaX: 100_000, deltaY: 100_000 });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const box = image.getBoundingClientRect();
    const view = image.closest("[data-picture-keys]")?.getBoundingClientRect();
    if (!view) {
      throw new Error("the picture should be in its viewport");
    }
    expect(box.right).toBeGreaterThanOrEqual(view.right - 1);
    expect(box.bottom).toBeGreaterThanOrEqual(view.bottom - 1);
  });

  describe("once zoomed", () => {
    const zoomedIn = async (props: { width?: number } = {}) => {
      const screen = await renderInBrowser(<Viewer {...props} />);
      await expect
        .element(screen.getByRole("button", { name: "Zoom: Fit" }))
        .toBeVisible();
      const image = screen.getByRole("img").element();
      const pane = image.closest("[data-picture-keys]");
      if (!(pane instanceof HTMLElement)) {
        throw new Error("the picture should be in a pane");
      }
      pinch(image, 3, { clientX: 20, clientY: 20 });
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBeGreaterThan(2);
      });
      return { image, pane, screen };
    };
    const expectOnEdges = (image: Element, pane: Element) => {
      const box = image.getBoundingClientRect();
      const view = pane.getBoundingClientRect();
      if (box.width >= view.width) {
        expect(box.left).toBeLessThanOrEqual(view.left + 1);
        expect(box.right).toBeGreaterThanOrEqual(view.right - 1);
      }
      if (box.height >= view.height) {
        expect(box.top).toBeLessThanOrEqual(view.top + 1);
        expect(box.bottom).toBeGreaterThanOrEqual(view.bottom - 1);
      }
    };
    const press = (
      target: Element,
      type: string,
      clientX: number,
      clientY: number,
    ) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          cancelable: true,
          clientX,
          clientY,
          pointerId: 1,
        }),
      );
    };

    it("stops a drag at the picture's edge", async () => {
      const { image, pane } = await zoomedIn();
      press(image, "pointerdown", 100, 100);
      press(window.document.body, "pointermove", 3000, 3000);
      press(window.document.body, "pointerup", 3000, 3000);
      expectOnEdges(image, pane);
      const before = transformOf(image);
      press(image, "pointermove", 0, 0);
      expect(transformOf(image)).toBe(before);
    });

    it("keeps the picture on its edges zooming out somewhere else", async () => {
      const { image, pane } = await zoomedIn();
      const rect = pane.getBoundingClientRect();
      pinch(image, 0.5, { clientX: rect.right - 5, clientY: rect.bottom - 5 });
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBeLessThan(2);
      });
      expectOnEdges(image, pane);
    });

    it("keeps its size on screen and its place when the pane resizes", async () => {
      const { image, screen } = await zoomedIn();
      const width = image.getBoundingClientRect().width;
      const word = screen.getByRole("button", { name: /^Zoom: \d+%$/ });
      const label = word.element().getAttribute("aria-label");
      await screen.rerender(<Viewer width={300} />);
      await vi.waitFor(() => {
        expect(image.clientWidth).toBeLessThan(352);
      });
      await vi.waitFor(() => {
        expect(image.getBoundingClientRect().width).toBeCloseTo(width, 0);
      });
      await expect.element(word).toHaveAttribute("aria-label", label);
    });

    it("moves with the arrows only while the picture has the keyboard", async () => {
      const { image, pane } = await zoomedIn();
      const arrow = () => {
        const event = new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "ArrowRight",
        });
        (document.activeElement ?? document.body).dispatchEvent(event);
        return event;
      };
      const before = transformOf(image);
      expect(arrow().defaultPrevented).toBe(false);
      expect(transformOf(image)).toBe(before);

      pane.focus();
      expect(arrow().defaultPrevented).toBe(true);
      expect(transformOf(image)).not.toBe(before);
    });
  });

  it("moves the slider with a pinch, and zooms when the slider moves", async () => {
    const screen = await renderInBrowser(<Viewer />);
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const slider = screen.getByRole("slider", { name: "Zoom" });
    await expect.element(slider).toHaveAttribute("aria-valuenow", "0");
    await expect
      .element(screen.getByRole("button", { name: "Zoom out" }))
      .toBeDisabled();
    const image = screen.getByRole("img").element();

    pinch(image, 3);
    await expect
      .element(screen.getByRole("button", { name: /^Zoom: \d+%$/ }))
      .toBeVisible();
    const pinched = Number(slider.element().getAttribute("aria-valuenow"));
    expect(pinched).toBeGreaterThan(0);

    slider.element().focus();
    slider
      .element()
      .dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "End" }),
      );
    await expect.poll(() => scaleOf(image)).toBeGreaterThan(3);
    await expect
      .element(screen.getByRole("button", { name: "Zoom in" }))
      .toBeDisabled();
  });

  it("answers the zoom chords only while it has the keyboard", async () => {
    const screen = await renderInBrowser(<Viewer />);
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const image = screen.getByRole("img").element();
    expect(zoomChord("zoomIn")).toBe(false);
    expect(scaleOf(image)).toBe(1);

    wheel(image, { ctrlKey: true, deltaY: 1 });
    image.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0 }),
    );
    expect(pictureHoldingKeyboard()).not.toBeNull();
    expect(zoomChord("zoomIn")).toBe(true);
    expect(scaleOf(image)).toBeGreaterThan(1);
    expect(zoomChord("zoomReset")).toBe(true);
    expect(scaleOf(image)).toBe(1);
  });

  it("answers the zoom chords from a panel holding the keyboard", async () => {
    const screen = await renderInBrowser(
      <div data-testid="panel" role="dialog" tabIndex={-1}>
        <Viewer />
      </div>,
    );
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const panel = screen.getByTestId("panel").element();
    if (panel instanceof HTMLElement) {
      panel.focus();
    }
    expect(zoomChord("zoomIn")).toBe(true);
  });

  it("leaves a press alone while the picture has nowhere to move", async () => {
    const screen = await renderInBrowser(<Viewer />);
    await expect
      .element(screen.getByRole("button", { name: "Zoom: Fit" }))
      .toBeVisible();
    const event = new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      cancelable: true,
    });
    screen.getByRole("img").element().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  describe("by a click, as a browser shows a picture", () => {
    const SMALL = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="100%" height="100%" fill="red"/></svg>`)}`;

    const atFit = async (url?: string) => {
      const screen = await renderInBrowser(
        <Viewer {...(url ? { url } : {})} />,
      );
      await expect
        .element(screen.getByRole("button", { name: "Zoom: Fit" }))
        .toBeVisible();
      const image = screen.getByRole("img").element();
      const pane = image.closest("[data-picture-keys]");
      if (!(pane instanceof HTMLElement)) {
        throw new Error("the picture should be in a pane");
      }
      return { image, pane, screen };
    };
    const cursorOf = (element: Element) =>
      globalThis.getComputedStyle(element).cursor;
    /** A press at a point, moved by `by`, let go, and the click the browser sends after it. */
    const press = (
      target: Element,
      at: { x: number; y: number },
      by = { x: 0, y: 0 },
    ) => {
      const point = (x: number, y: number) => ({
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: x,
        clientY: y,
      });
      target.dispatchEvent(new PointerEvent("pointerdown", point(at.x, at.y)));
      if (by.x !== 0 || by.y !== 0) {
        window.dispatchEvent(
          new PointerEvent("pointermove", point(at.x + by.x, at.y + by.y)),
        );
      }
      window.dispatchEvent(
        new PointerEvent("pointerup", point(at.x + by.x, at.y + by.y)),
      );
      target.dispatchEvent(
        new MouseEvent("click", point(at.x + by.x, at.y + by.y)),
      );
    };
    /** Where a point falls across the picture, as fractions of its box. */
    const spotOf = (image: Element, x: number, y: number) => {
      const box = image.getBoundingClientRect();
      return {
        x: (x - box.left) / box.width,
        y: (y - box.top) / box.height,
      };
    };
    const settled = async (image: Element) => {
      let last = "";
      await vi.waitFor(() => {
        const now = JSON.stringify(image.getBoundingClientRect());
        const same = now === last;
        last = now;
        expect(same).toBe(true);
      });
    };

    it("shows the zoom-in cursor on a picture larger than its pane", async () => {
      const { image } = await atFit();
      expect(cursorOf(image)).toBe("zoom-in");
    });

    it("leaves a picture that fits at its actual size without one", async () => {
      const { image } = await atFit(SMALL);
      expect(cursorOf(image)).toBe("auto");
      const box = image.getBoundingClientRect();
      press(image, { x: box.left + 5, y: box.top + 5 });
      await new Promise(requestAnimationFrame);
      expect(scaleOf(image)).toBe(1);
    });

    it("zooms in at the spot clicked, then fits again on the next click", async () => {
      const { image, pane } = await atFit();
      const box = image.getBoundingClientRect();
      const at = {
        x: box.left + box.width * 0.25,
        y: box.top + box.height * 0.3,
      };
      const before = spotOf(image, at.x, at.y);

      press(image, at);
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBeGreaterThan(2);
      });
      await settled(image);
      const after = spotOf(image, at.x, at.y);
      expect(after.x).toBeCloseTo(before.x, 2);
      expect(after.y).toBeCloseTo(before.y, 2);
      expect(cursorOf(pane)).toBe("grab");

      press(image, at);
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBe(1);
      });
      expect(cursorOf(image)).toBe("zoom-in");
    });

    it("moves a zoomed picture on a drag and leaves its zoom alone", async () => {
      const { image } = await atFit();
      const box = image.getBoundingClientRect();
      const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      press(image, at);
      await vi.waitFor(() => {
        expect(scaleOf(image)).toBeGreaterThan(2);
      });
      await settled(image);
      const zoomed = scaleOf(image);
      const was = transformOf(image);

      press(image, at, { x: 60, y: 40 });
      await new Promise(requestAnimationFrame);
      expect(scaleOf(image)).toBe(zoomed);
      expect(transformOf(image)).not.toBe(was);
    });

    it("takes a drag at Fit for no click", async () => {
      const { image } = await atFit();
      const box = image.getBoundingClientRect();
      press(image, { x: box.left + 20, y: box.top + 20 }, { x: 30, y: 0 });
      await new Promise(requestAnimationFrame);
      expect(scaleOf(image)).toBe(1);
    });
  });
});
