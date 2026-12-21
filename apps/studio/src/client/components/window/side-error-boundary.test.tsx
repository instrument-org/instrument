import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, within } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PaneTopContext } from "./pane-top";
import { SideErrorBoundary } from "./side-error-boundary";

// Sending a report is the report button's own business, tested with it.
vi.mock("../report-error-button", () => ({
  ReportErrorButton: () => null,
}));

const send = vi.fn(() => Promise.resolve(null));

beforeEach(() => {
  // React and the capture both write a caught error to the console.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  window.api.captureException = send;
});

afterEach(() => {
  delete window.api.captureException;
  vi.restoreAllMocks();
  send.mockClear();
});

function Throws(): ReactNode {
  throw new Error("screen broke");
}

/**
 * A ref callback that sets state on every commit, which React stops with
 * #185 from the commit. It closes over the count, so the React Compiler
 * keeps no one callback across renders and each commit calls it again.
 */
function RefLoops() {
  const [count, setCount] = useState(0);
  return (
    <div
      // oxlint-disable-next-line studio/no-inline-state-ref -- the loop this rule guards against is what the test needs
      ref={() => {
        setCount(count + 1);
      }}
    />
  );
}

function Side({
  children,
  label,
  resetKey = "tab-1",
}: {
  children: ReactNode;
  label: string;
  resetKey?: string;
}) {
  return (
    <section aria-label={label}>
      <PaneTopContext
        value={{
          corner: <button type="button">Close Split</button>,
          lead: undefined,
          placeItems: null,
          tabMenu: () => null,
        }}
      >
        <SideErrorBoundary resetKey={resetKey}>{children}</SideErrorBoundary>
      </PaneTopContext>
    </section>
  );
}

it.each([
  ["in render", <Throws key="throws" />, "screen broke"],
  // The shape of React's #185 from a page host's ref callback.
  [
    "from a ref callback",
    <RefLoops key="loops" />,
    "Maximum update depth exceeded",
  ],
])("keeps a side's error %s to that side", (_, broken, message) => {
  renderWithProviders(
    <>
      <Side label="Left side">{broken}</Side>
      <Side label="Right side">
        <p>Still here</p>
      </Side>
    </>,
  );

  const left = screen.getByRole("region", { name: "Left side" });
  const right = screen.getByRole("region", { name: "Right side" });
  expect(within(left).getByText("Something went wrong")).toBeTruthy();
  // The row's ends stay, so the side can still be closed.
  expect(
    within(left).getByRole("button", { name: "Close Split" }),
  ).toBeTruthy();
  expect(within(right).getByText("Still here")).toBeTruthy();
  expect(within(right).queryByText("Something went wrong")).toBeNull();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      context: expect.objectContaining({ mechanism: "error-boundary" }),
      error: expect.objectContaining({
        value: expect.stringContaining(message),
      }),
    }),
  );
});

it("draws the side afresh on Try again and when another tab comes up", () => {
  let isBroken = true;
  function BrokenOnce() {
    if (isBroken) {
      throw new Error("screen broke");
    }
    return <p>Back</p>;
  }
  const { rerender } = renderWithProviders(
    <Side label="Left side">
      <BrokenOnce />
    </Side>,
  );
  isBroken = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Back")).toBeTruthy();

  isBroken = true;
  rerender(
    <Side label="Left side" resetKey="tab-1">
      <BrokenOnce key="again" />
    </Side>,
  );
  expect(screen.getByText("Something went wrong")).toBeTruthy();
  isBroken = false;
  rerender(
    <Side label="Left side" resetKey="tab-2">
      <BrokenOnce key="again" />
    </Side>,
  );
  expect(screen.getByText("Back")).toBeTruthy();
});
