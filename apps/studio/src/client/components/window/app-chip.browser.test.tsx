import { SETTINGS_TAB_ICONS } from "@/client/components/settings/settings-tab-icons";
import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { AddressMark, AppChip, ScreenMark } from "./app-chip";

/** The chip at the head of a field as wide as `width`, a name after it. */
const field = (width: number) => (
  <div className="@container/field flex" style={{ width }}>
    <AppChip app="files" nameFolds />
    <span>todo.md</span>
  </div>
);

describe("the app chip in the address field", () => {
  it.each([
    {
      name: "says its app's name in a field with room",
      shown: true,
      width: 500,
    },
    {
      name: "shows its mark alone in a narrow field",
      shown: false,
      width: 250,
    },
  ])("$name", async ({ shown, width }) => {
    await renderInBrowser(field(width));
    const name = page.getByText("Files").element();
    expect(name.getBoundingClientRect().width > 1).toBe(shown);
  });
});

describe("the mark of an address", () => {
  it.each([
    {
      address: "instrument://project/garden",
      mark: <ScreenMark name="projects" />,
      name: "is the Projects page's for a project",
    },
    {
      address: "instrument://memory/garden",
      mark: <SETTINGS_TAB_ICONS.Memory />,
      name: "is the Memory page's for a memory",
    },
    {
      address: "instrument://skill/garden",
      mark: <SETTINGS_TAB_ICONS.Skills />,
      name: "is the Skills page's for a skill",
    },
  ])("$name", async ({ address, mark }) => {
    await renderInBrowser(
      <>
        <div data-testid="address">
          <AddressMark address={address} />
        </div>
        <div data-testid="page">{mark}</div>
      </>,
    );
    const drawn = (id: string) =>
      page.getByTestId(id).element().querySelector("svg")?.innerHTML;
    expect(drawn("page")).toBeTruthy();
    expect(drawn("address")).toBe(drawn("page"));
  });
});
