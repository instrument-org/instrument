import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDotArrival } from "./use-dot-arrival";

const animate = vi.hoisted(() => vi.fn(() => ({ complete: vi.fn() })));
vi.mock("motion/react", () => ({ animate }));

function Dot({ shown }: { shown: boolean }) {
  const { dotRef, haloRef } = useDotArrival(shown);
  return shown ? (
    <>
      <span ref={haloRef} />
      <span ref={dotRef} />
    </>
  ) : null;
}

describe("useDotArrival", () => {
  let now = 0;
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    animate.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("leaves a dot still that shows when its owner mounts", () => {
    render(<Dot shown />);
    now = 5000;
    expect(animate).not.toHaveBeenCalled();
  });

  it("leaves a dot still that arrives while its owner settles", () => {
    const { rerender } = render(<Dot shown={false} />);
    now = 1000;
    rerender(<Dot shown />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("springs in a dot and its halo that arrive later", () => {
    const { rerender } = render(<Dot shown={false} />);
    now = 5000;
    rerender(<Dot shown />);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("leaves an arriving dot still under reduced motion", () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const { rerender } = render(<Dot shown={false} />);
    now = 5000;
    rerender(<Dot shown />);
    expect(animate).not.toHaveBeenCalled();
  });
});
