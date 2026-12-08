import {
  type RailBounds,
  StudioSidebarRail,
} from "@/client/components/studio-sidebar-rail";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

const BOUNDS: RailBounds = { collapse: 160, initial: 250, max: 480, min: 200 };
const WIDTH_KEY = "test.rail-width";
const widthAtom = atomWithStorage(WIDTH_KEY, BOUNDS.initial, undefined, {
  getOnInit: true,
});

// jsdom implements PointerEvent but not pointer capture. The rail only ever
// asks for capture and checks whether it still holds it, so inert stubs are
// enough to let a drag start and end.
beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
});

beforeEach(() => {
  // The width is storage-backed with `getOnInit`, so a value a test commits
  // would otherwise become the next test's initial width.
  localStorage.clear();
});

function handle() {
  return screen.getByLabelText("Resize sidebar");
}

function railElement(isOpen: boolean) {
  return (
    <StudioSidebarRail
      bounds={BOUNDS}
      isOpen={isOpen}
      label="Resize sidebar"
      onCollapse={vi.fn()}
      widthAtom={widthAtom}
    >
      <div />
    </StudioSidebarRail>
  );
}

function renderRail() {
  const rendered = renderWithProviders(railElement(true));
  const rail = rendered.container.firstElementChild;
  if (!(rail instanceof HTMLElement)) {
    throw new TypeError("rail did not render");
  }
  return { ...rendered, rail };
}

// Long enough for the rail's spring (stiffness 520, damping 42) to visibly
// move, and for a settled value to be a settled value rather than a frame the
// spring is passing through.
const SPRING_SETTLE_MS = 400;

it("ends the drag and commits the width when pointer capture is lost", async () => {
  const { rail, store } = renderRail();

  fireEvent.pointerDown(handle(), { button: 0, clientX: 250, pointerId: 1 });
  fireEvent.pointerMove(handle(), { clientX: 300, pointerId: 1 });

  // Capture can end without a pointerup ever arriving: the element is replaced,
  // the window loses the device, the OS takes the gesture.
  fireEvent.lostPointerCapture(handle(), { pointerId: 1 });

  expect(store.get(widthAtom)).toBe(300);

  // The drag is over, so a pointer merely passing over the handle must not
  // resize the rail. Motion flushes a set width to the DOM on the next frame,
  // so give it a couple before reading the style back.
  fireEvent.pointerMove(handle(), { clientX: 350, pointerId: 1 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(rail.style.width).toBe("300px");
});

it("lets a drag take the width back from the opening slide's springs", async () => {
  const { container, rerender } = renderWithProviders(railElement(false));
  rerender(railElement(true));
  const rail = container.firstElementChild;
  if (!(rail instanceof HTMLElement)) {
    throw new TypeError("rail did not render");
  }

  // The springs toward the stored width (250) are in flight; grab the handle
  // and drag elsewhere before they land.
  fireEvent.pointerDown(handle(), { button: 0, clientX: 250, pointerId: 1 });
  fireEvent.pointerMove(handle(), { clientX: 320, pointerId: 1 });

  await new Promise((resolve) => setTimeout(resolve, SPRING_SETTLE_MS));

  expect(rail.style.width).toBe("320px");
});

it("lets a drag take the width back from the double-click reset's springs", async () => {
  // A stored width away from the default, so the double-click reset has
  // somewhere to spring to.
  localStorage.setItem(WIDTH_KEY, "480");
  const { rail } = renderRail();

  fireEvent.doubleClick(handle());

  // The reset's springs toward the default width (250) are in flight; grab the
  // handle and drag elsewhere before they land.
  fireEvent.pointerDown(handle(), { button: 0, clientX: 250, pointerId: 1 });
  fireEvent.pointerMove(handle(), { clientX: 400, pointerId: 1 });

  await new Promise((resolve) => setTimeout(resolve, SPRING_SETTLE_MS));

  expect(rail.style.width).toBe("400px");
});

function droppingRail(isOpen: boolean, contentKey = "first") {
  return (
    <StudioSidebarRail
      bounds={BOUNDS}
      contentKey={contentKey}
      isOpen={isOpen}
      label="Resize sidebar"
      onCollapse={vi.fn()}
      side="right"
      unmountsWhenClosed
      widthAtom={widthAtom}
    >
      <div data-testid="inside" />
    </StudioSidebarRail>
  );
}

it("keeps children it drops once closed through the slide shut", async () => {
  const { rerender } = renderWithProviders(droppingRail(true));
  rerender(droppingRail(false));

  expect(screen.getByTestId("inside")).toBeTruthy();
  await vi.waitFor(
    () => {
      expect(screen.queryByTestId("inside")).toBeNull();
    },
    { timeout: 2000 },
  );
});

it("closes at once on a switch to other content", () => {
  const { rerender } = renderWithProviders(droppingRail(true));
  rerender(droppingRail(false, "second"));

  expect(screen.queryByTestId("inside")).toBeNull();
});

it("slides out past the right edge on the right", async () => {
  const { container, rerender } = renderWithProviders(droppingRail(true));
  const panel = container.querySelector<HTMLElement>("[inert], .border-l");
  rerender(droppingRail(false));

  await vi.waitFor(
    () => {
      expect(panel?.style.transform).toBe(`translateX(${BOUNDS.initial}px)`);
    },
    { timeout: 2000 },
  );
});

function peekingRail(isPeeking: boolean) {
  return (
    <StudioSidebarRail
      bounds={BOUNDS}
      isOpen={isPeeking}
      isPeeking={isPeeking}
      label="Resize sidebar"
      onCollapse={vi.fn()}
      widthAtom={widthAtom}
    >
      <div data-testid="inside" />
    </StudioSidebarRail>
  );
}

it("slides out over the content for a look and back, never taking room", async () => {
  const { container, rerender } = renderWithProviders(peekingRail(false));
  const rail = container.firstElementChild;
  if (!(rail instanceof HTMLElement)) {
    throw new TypeError("rail did not render");
  }
  const panel = () => screen.getByTestId("inside").parentElement;
  rerender(peekingRail(true));

  expect(rail.classList.contains("absolute")).toBe(true);
  expect(screen.queryByLabelText("Resize sidebar")).toBeNull();
  expect(screen.queryByLabelText("Hide the sidebar")).toBeNull();
  expect(panel()?.hasAttribute("data-peek")).toBe(true);
  await vi.waitFor(
    () => {
      expect(panel()?.style.transform).toBe("none");
    },
    { timeout: 2000 },
  );

  rerender(peekingRail(false));
  // Still over the content while it slides back, so it is seen going.
  expect(rail.classList.contains("absolute")).toBe(true);
  await vi.waitFor(
    () => {
      expect(rail.classList.contains("absolute")).toBe(false);
    },
    { timeout: 2000 },
  );
  expect(panel()?.style.transform).toBe(`translateX(-${BOUNDS.initial}px)`);
  expect(rail.style.width).toBe("0px");
});

it("keeps a look let go with the pointer over it out until the pointer leaves", async () => {
  const { container, rerender } = renderWithProviders(peekingRail(false));
  const rail = container.firstElementChild;
  if (!(rail instanceof HTMLElement)) {
    throw new TypeError("rail did not render");
  }
  const panel = () => screen.getByTestId("inside").parentElement;
  rerender(peekingRail(true));
  fireEvent.pointerMove(screen.getByTestId("inside"));
  rerender(peekingRail(false));
  expect(panel()?.hasAttribute("data-peek")).toBe(true);
  await vi.waitFor(
    () => {
      expect(panel()?.style.transform).toBe("none");
    },
    { timeout: 2000 },
  );

  const shown = panel();
  if (!shown) {
    throw new TypeError("panel did not render");
  }
  fireEvent.pointerLeave(shown);
  expect(panel()?.hasAttribute("data-peek")).toBe(false);
  await vi.waitFor(
    () => {
      expect(rail.classList.contains("absolute")).toBe(false);
    },
    { timeout: 2000 },
  );
});

it("draws a stored width past the box's bounds capped, and restores it once there is room", async () => {
  // Dragged to 460 in a wider box, the way one width serves every Files tab.
  const keptAtom = atom(460);
  const rail = (max: number) => (
    <StudioSidebarRail
      bounds={{ ...BOUNDS, max }}
      isOpen
      label="Resize sidebar"
      onCollapse={vi.fn()}
      widthAtom={keptAtom}
    >
      <div />
    </StudioSidebarRail>
  );
  const rendered = renderWithProviders(rail(300));
  const element = rendered.container.firstElementChild;
  if (!(element instanceof HTMLElement)) throw new TypeError("no rail");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(element.style.width).toBe("300px");

  rendered.rerender(rail(480));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(element.style.width).toBe("460px");
  expect(rendered.store.get(keptAtom)).toBe(460);
});

it("draws a stored width written outside it at once", async () => {
  const { rail, store } = renderRail();
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Another window's write, or a width derived from the box.
  store.set(widthAtom, 300);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(rail.style.width).toBe("300px");
});

it("lands an opening slide home when the box resizes during it", async () => {
  // Coming back as a window widens past the room it needs, the panel's
  // bounds move with every frame of the resize while it slides in.
  const rail = (isOpen: boolean, max: number) => (
    <StudioSidebarRail
      bounds={{ ...BOUNDS, max }}
      isOpen={isOpen}
      label="Resize sidebar"
      onCollapse={vi.fn()}
      side="right"
      widthAtom={widthAtom}
    >
      <div />
    </StudioSidebarRail>
  );
  const { container, rerender } = renderWithProviders(rail(false, 300));
  const panel = container.querySelector<HTMLElement>("[inert]");
  rerender(rail(true, 300));
  await new Promise((resolve) => setTimeout(resolve, 20));
  rerender(rail(true, 310));

  await new Promise((resolve) => setTimeout(resolve, SPRING_SETTLE_MS));
  expect(panel?.style.transform).toMatch(/^(none|translateX\(0px\))?$/);
});
