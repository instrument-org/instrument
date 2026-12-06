// @vitest-environment jsdom
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sidebarPeekAtom } from "./held-chord-hints";
import { SidebarHiddenHint } from "./sidebar-hidden-hint";

const stands = vi.hoisted(() => ({ setup: false }));

vi.mock("@/client/components/setup/use-setup-state", () => ({
  useIsSetupUp: () => stands.setup,
}));

/** A sidebar toggle on screen, as a group's strip draws it. */
function Toggle() {
  return (
    <button
      data-sidebar-toggle=""
      ref={(element) => {
        if (element) {
          element.getBoundingClientRect = () =>
            DOMRect.fromRect({ height: 28, width: 28, x: 80, y: 8 });
        }
      }}
      type="button"
    />
  );
}

function draw(isOpen: boolean, { hasToggle = true } = {}) {
  const store = createStore();
  store.set(sidebarOpenAtom, isOpen);
  render(
    <Provider store={store}>
      {hasToggle && <Toggle />}
      <SidebarHiddenHint />
    </Provider>,
  );
  return store;
}

function setOpen(store: ReturnType<typeof createStore>, isOpen: boolean) {
  act(() => {
    store.set(sidebarOpenAtom, isOpen);
  });
}

const card = () => screen.queryByRole("dialog", { name: "Sidebar hidden" });

beforeEach(() => {
  stands.setup = false;
});

describe("the hint after the sidebar is put away", () => {
  it("shows when the sidebar goes from out to away", async () => {
    const store = draw(true);
    expect(card()).toBeNull();
    setOpen(store, false);
    expect((await screen.findByRole("dialog")).textContent).toBe(
      "Sidebar hiddenClick this button or press ⌘B to show it again.Got it",
    );
  });

  it("doesn't show in a window that opens with the sidebar away", () => {
    draw(false);
    expect(card()).toBeNull();
  });

  it("doesn't show again once seen, in this window or another", async () => {
    const store = draw(true);
    setOpen(store, false);
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(card()).toBeNull();
    setOpen(store, true);
    setOpen(store, false);
    expect(card()).toBeNull();
    cleanup();
    setOpen(draw(true), false);
    expect(card()).toBeNull();
  });

  it("goes when the sidebar comes back", async () => {
    const store = draw(true);
    setOpen(store, false);
    await screen.findByRole("dialog");
    setOpen(store, true);
    expect(card()).toBeNull();
  });

  it("goes on Escape", async () => {
    const store = draw(true);
    setOpen(store, false);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(card()).toBeNull();
  });

  it("doesn't show for a look while ⌃ is held", () => {
    const store = draw(false);
    act(() => {
      store.set(sidebarPeekAtom, true);
    });
    act(() => {
      store.set(sidebarPeekAtom, false);
    });
    expect(card()).toBeNull();
  });

  it.each([
    ["over setup", { setup: true, hasToggle: true }],
    ["with no toggle on screen", { setup: false, hasToggle: false }],
  ])("waits, unseen, when the sidebar goes away %s", async (_, over) => {
    stands.setup = over.setup;
    setOpen(draw(true, { hasToggle: over.hasToggle }), false);
    expect(card()).toBeNull();
    cleanup();
    stands.setup = false;
    setOpen(draw(true), false);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});
