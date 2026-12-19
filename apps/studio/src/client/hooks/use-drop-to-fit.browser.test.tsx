import { useRef } from "react";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { useDropToFit } from "./use-drop-to-fit";

const DROP_ORDER = ["[data-detail]"];

// `count` changes only an attribute outside the row, so a render with a new
// one changes nothing the row's fit depends on.
function Row({ count, wide }: { count: number; wide: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useDropToFit({ content, dropOrder: DROP_ORDER, row, slot });
  return (
    <div data-count={count}>
      <div className="relative flex" ref={row} style={{ width: 200 }}>
        <button type="button">Copy</button>
        <div className="relative flex min-w-0 flex-1" ref={slot}>
          <div className="flex w-max" ref={content}>
            {/* Its width set by its class alone, as Tailwind sets it. */}
            <span className={wide ? "w-100" : "w-5"} data-detail="">
              Detail
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

it("measures nothing when the row renders with nothing in it changed, and fits again when a detail's class widens it", async () => {
  const screen = await render(<Row count={0} wide={false} />);
  // A font finishing fits again by itself, which would stand in for the
  // class watch below.
  await document.fonts.ready;
  const detail = screen.container.querySelector("[data-detail]");
  expect(detail?.hasAttribute("data-dropped")).toBe(false);

  const reads = vi.spyOn(Element.prototype, "getBoundingClientRect");
  await screen.rerender(<Row count={1} wide={false} />);
  expect(screen.container.querySelector("[data-count='1']")).not.toBeNull();
  expect(reads).not.toHaveBeenCalled();
  reads.mockRestore();

  await screen.rerender(<Row count={1} wide />);
  await expect.poll(() => detail?.hasAttribute("data-dropped")).toBe(true);
});
