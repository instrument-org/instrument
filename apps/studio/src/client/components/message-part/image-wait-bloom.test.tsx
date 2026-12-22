import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ImageWaitBloom } from "./image-wait-bloom";

vi.mock("@/client/lib/favicon-url", () => ({ useScreenTheme: () => "light" }));

it("draws in a box that opened from nothing, reported out of view and in view at once", () => {
  vi.useFakeTimers();
  const drawArrays = vi.fn();
  // Every other call of the context answers something that passes for a handle.
  const gl = new Proxy(
    { drawArrays, getExtension: () => null },
    { get: (target, name) => Reflect.get(target, name) ?? (() => ({})) },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    // `as`: a stand-in for the parts of WebGL the shader's setup calls.
    gl as unknown as WebGLRenderingContext,
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  let report: (entries: { isIntersecting: boolean }[]) => void = () =>
    undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof report) {
        report = callback;
      }
      disconnect = () => undefined;
      observe = () => undefined;
    },
  );
  render(<ImageWaitBloom fallback={null} />);
  report([{ isIntersecting: false }, { isIntersecting: true }]);
  vi.advanceTimersByTime(50);
  expect(drawArrays).toHaveBeenCalled();
});
