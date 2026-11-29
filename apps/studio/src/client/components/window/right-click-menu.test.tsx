import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { RightClickMenu, useShowRightClickMenu } from "./right-click-menu";

function Link({ run }: { run: () => void }) {
  const showMenu = useShowRightClickMenu();
  return (
    <a
      href="https://example.com/"
      onContextMenu={(event) => {
        event.preventDefault();
        showMenu(event, [
          { label: "Open Link in New Tab", run: vi.fn() },
          { separator: true },
          { label: "Copy Link", run },
        ]);
      }}
    >
      Example
    </a>
  );
}

it("draws a right click's rows as the app's menu and runs the one picked", async () => {
  const run = vi.fn();
  renderWithProviders(
    <>
      <Link run={run} />
      <RightClickMenu />
    </>,
  );

  const press = fireEvent.contextMenu(screen.getByText("Example"));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(press).toBe(false);
  expect(
    screen.getAllByRole("menuitem").map((item) => item.textContent),
  ).toEqual(["Open Link in New Tab", "Copy Link"]);
  expect(screen.getByRole("separator")).toBeDefined();

  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Copy Link" }), {
    key: "Enter",
  });

  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("menu")).toBeNull();
});
