import { zoomAtom } from "@/client/atoms/zoom";
import { ZoomToast } from "@/client/components/zoom-controls";
import { renderWithDefaultStore } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextSizeStep } from "./text-size";

const store = getDefaultStore();

function renderStep() {
  const onContinue = vi.fn();
  renderWithDefaultStore(
    <>
      <TextSizeStep
        hold={() => {}}
        isLast={false}
        isNewStepOnly={false}
        onContinue={onContinue}
        onFinish={() => {}}
        step="text-size"
      />
      <ZoomToast />
    </>,
  );
  return { onContinue };
}

function press(key: string) {
  fireEvent.keyDown(screen.getByRole("slider", { name: "Text size" }), { key });
}

function shownSize() {
  return screen.getByTestId("text-size-example").style.zoom;
}

function goOn() {
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

function readoutClass() {
  return screen.getByText(/App zoom/).parentElement?.className;
}

afterEach(() => {
  act(() => {
    store.set(zoomAtom, 1);
  });
});

describe("TextSizeStep", () => {
  it("resizes the example alone until Continue, then the app, with no zoom readout", () => {
    const { onContinue } = renderStep();
    press("ArrowRight");
    press("ArrowRight");
    expect(shownSize()).toBe("1.25");
    expect(store.get(zoomAtom)).toBe(1);
    goOn();
    expect(store.get(zoomAtom)).toBe(1.25);
    expect(readoutClass()).toContain("opacity-0");
    expect(onContinue).toHaveBeenCalledOnce();
    // The next change is read out as ever.
    act(() => {
      store.set(zoomAtom, 1.5);
    });
    expect(readoutClass()).toContain("opacity-100");
  });

  it("keeps a zoom past its stops when nothing is picked", () => {
    store.set(zoomAtom, 0.5);
    renderStep();
    expect(shownSize()).toBe("0.5");
    goOn();
    expect(store.get(zoomAtom)).toBe(0.5);
  });

  it("follows a zoom chord pressed after a pick", () => {
    renderStep();
    press("End");
    expect(shownSize()).toBe("1.5");
    act(() => {
      store.set(zoomAtom, 0.9);
    });
    expect(shownSize()).toBe("0.9");
  });
});
