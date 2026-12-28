import { zoomAtom } from "@/client/atoms/zoom";
import { ZoomToast } from "@/client/components/zoom-controls";
import { renderWithDefaultStore } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextSizeIntro } from "./text-size-intro";

const store = getDefaultStore();

function renderIntro() {
  const onClose = vi.fn();
  renderWithDefaultStore(
    <>
      <TextSizeIntro onClose={onClose} onExited={() => {}} />
      <ZoomToast />
    </>,
  );
  return { onClose };
}

function pickLargest() {
  fireEvent.keyDown(screen.getByRole("slider", { name: "Text size" }), {
    key: "End",
  });
}

afterEach(() => {
  act(() => {
    store.set(zoomAtom, 1);
  });
});

describe("TextSizeIntro", () => {
  it("gives the app each size as it is picked, with no zoom readout, and Return keeps it", () => {
    const { onClose } = renderIntro();
    pickLargest();
    expect(store.get(zoomAtom)).toBe(1.5);
    expect(screen.getByText(/App zoom/).parentElement?.className).toContain(
      "opacity-0",
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter" });
    expect(store.get(zoomAtom)).toBe(1.5);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "Escape",
      () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
    ],
    [
      "Close",
      () => fireEvent.click(screen.getByRole("button", { name: "Close" })),
    ],
  ])("goes back to the size it opened at on %s", (_name, dismiss) => {
    store.set(zoomAtom, 0.95);
    const { onClose } = renderIntro();
    pickLargest();
    dismiss();
    expect(store.get(zoomAtom)).toBe(0.95);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps a zoom chord pressed after a pick", () => {
    renderIntro();
    pickLargest();
    act(() => {
      store.set(zoomAtom, 1.1);
    });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(store.get(zoomAtom)).toBe(1.1);
  });
});
