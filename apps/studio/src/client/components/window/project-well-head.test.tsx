import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WellHead } from "./project-well-head";

/** The head of a project with `count` tab groups in this window, and `there` of them in other windows. */
function renderHead({
  count = 0,
  isFolded = false,
  there,
  windows = 1,
}: {
  count?: number;
  isFolded?: boolean;
  there: number;
  windows?: number;
}) {
  const groups = new Set(Array.from({ length: there }, (_, at) => `g${at}`));
  const ways = { onBringForward: vi.fn(), onFold: vi.fn(), onNew: vi.fn() };
  renderWithProviders(
    <WellHead
      chord={undefined}
      count={count}
      elsewhere={there === 0 ? undefined : { groups, windows }}
      isDropInto={false}
      isFolded={isFolded}
      isPinned
      onCloseGroups={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onPress={vi.fn()}
      onTogglePin={vi.fn()}
      project={{
        created: new Date(0),
        icon: "cooking-pot",
        id: "kitchen",
        name: "Kitchen",
      }}
      {...ways}
    />,
  );
  return { groups, ...ways };
}

/** What each button of the head shows, and what it is called where that is not what it shows. */
function shown() {
  return screen
    .getAllByRole("button")
    .map((button) =>
      [button.textContent, button.getAttribute("aria-label")]
        .filter(Boolean)
        .join(": "),
    );
}

describe("a project's tab groups in other windows, in its head", () => {
  const rest = ["New chat in “Kitchen”", "Unpin “Kitchen” from Sidebar"];

  it.each([
    [
      "with none here",
      { there: 29 },
      ["Kitchen", "29: 29 tab groups in another window"],
    ],
    [
      "open, with some here too",
      { count: 2, there: 27 },
      ["Kitchen", "27: 27 tab groups in another window"],
    ],
    [
      "folded, after how many are here",
      { count: 2, isFolded: true, there: 27 },
      ["Kitchen2", "27: 27 tab groups in another window"],
    ],
    [
      "nothing where there are none",
      { count: 2, isFolded: true, there: 0 },
      ["Kitchen2"],
    ],
    ["just one", { there: 1 }, ["Kitchen", "1: 1 tab group in another window"]],
    [
      "over several windows",
      { there: 29, windows: 2 },
      ["Kitchen", "29: 29 tab groups in other windows"],
    ],
  ])("%s", (_, head, expected) => {
    renderHead(head);
    expect(shown()).toEqual([...expected, ...rest]);
  });

  it("bring their window forward when pressed, folding nothing", () => {
    const { groups, onBringForward, onFold } = renderHead({
      count: 2,
      there: 27,
    });
    fireEvent.click(screen.getByRole("button", { name: /in another window$/ }));
    expect(onBringForward).toHaveBeenCalledExactlyOnceWith(groups);
    expect(onFold).not.toHaveBeenCalled();
  });
});
