// What a pick shows once it is made: the chip behind it, which the list draws
// rather than the tab. Measured, since jsdom has no layout.
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";

import { Tabs, TabsList, TabsTrigger } from "./tabs";

it("puts the chip in a tab list behind the tab picked", async () => {
  const view = await renderInBrowser(
    <Tabs defaultValue="list">
      <TabsList data-testid="list">
        <TabsTrigger value="list">List</TabsTrigger>
        <TabsTrigger value="columns">Columns and more</TabsTrigger>
      </TabsList>
    </Tabs>,
  );
  const list = view.getByTestId("list").element();
  const chip = () => {
    const style = getComputedStyle(list, "::before");
    return {
      left: Math.round(Number.parseFloat(style.left)),
      width: Math.round(Number.parseFloat(style.width)),
    };
  };
  const under = (name: string) => {
    const tab = view.getByRole("tab", { name }).element();
    return {
      left: Math.round(
        tab.getBoundingClientRect().left - list.getBoundingClientRect().left,
      ),
      width: Math.round(tab.getBoundingClientRect().width),
    };
  };
  expect(chip()).toEqual(under("List"));
  await view.getByRole("tab", { name: "Columns and more" }).click();
  await vi.waitFor(() => {
    expect(chip()).toEqual(under("Columns and more"));
  });
});
