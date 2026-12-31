import { ScreenVisitContext } from "@/client/components/window/screen-visit";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useFitWidth } from "./use-fit-width";

// jsdom lays nothing out, so every element it makes is zero by zero. The width
// is stubbed rather than styled because `clientWidth` is the whole of what the
// fit reads off the container, and a zero one is a state the app reaches too:
// the frame a viewer's scroll container mounts in.
function containerOfWidth(clientWidth: number) {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: clientWidth });
  return container;
}

describe("useFitWidth", () => {
  it("scales the content to the container, less a gutter either side", () => {
    const { result } = renderHook(() =>
      useFitWidth({
        container: containerOfWidth(832),
        contentWidth: 1000,
        initialFit: true,
        url: "/work/deck.pptx",
      }),
    );

    expect(result.current.zoom).toBe(0.8);
  });

  it("fits no further than the engine's own ceiling", () => {
    const { result } = renderHook(() =>
      useFitWidth({
        container: containerOfWidth(2032),
        contentWidth: 800,
        initialFit: true,
        url: "/work/deck.pptx",
        max: 2,
      }),
    );

    expect(result.current.zoom).toBe(2);
  });

  // Both are the same wait: something the fit needs has not arrived. Dividing
  // by either would land on the floor of the zoom range, which the control then
  // shows as the document's level until the real one turns up.
  it.each([
    {
      case: "the container has not been laid out",
      container: 0,
      content: 1000,
    },
    { case: "the content's own width is unknown", container: 832, content: 0 },
  ])("holds the opening level while $case", ({ container, content }) => {
    const { result } = renderHook(() =>
      useFitWidth({
        container: containerOfWidth(container),
        contentWidth: content,
        initialFit: true,
        url: "/work/deck.pptx",
      }),
    );

    expect(result.current.zoom).toBe(1);
  });

  it("goes back to the level picked for a file when its tab is drawn afresh, and to the fit once that is picked", () => {
    const container = containerOfWidth(832);
    const draw = (url: string) =>
      renderHook(
        () =>
          useFitWidth({ container, contentWidth: 1000, initialFit: true, url }),
        {
          wrapper: ({ children }) => (
            <ScreenVisitContext value={{ tabId: "tab_1", visitId: "tab_1" }}>
              {children}
            </ScreenVisitContext>
          ),
        },
      );
    const first = draw("/work/deck.pptx");
    act(() => {
      first.result.current.selectZoom(1.5);
    });
    first.unmount();

    expect(draw("/work/other.pptx").result.current.zoom).toBe(0.8);
    const second = draw("/work/deck.pptx");
    expect(second.result.current).toMatchObject({ isFit: false, zoom: 1.5 });
    act(() => {
      second.result.current.fit();
    });
    second.unmount();
    expect(draw("/work/deck.pptx").result.current.zoom).toBe(0.8);
  });
});
