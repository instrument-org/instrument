// What a pick shows once it is made: the chip behind it, which the list draws
// rather than the tab, and the check in a box. Measured, since jsdom has no
// layout.
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";

import { Checkbox } from "./checkbox";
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

it("draws the check in a box that keeps its own state", async () => {
  const view = await renderInBrowser(<Checkbox aria-label="Rolls" />);
  const box = view.getByRole("checkbox").element();
  const check = () => {
    const path = box.querySelector("path");
    if (!path) {
      throw new Error("no check");
    }
    const { opacity, strokeDashoffset } = getComputedStyle(path);
    return { opacity, strokeDashoffset };
  };
  const gone = { opacity: "0", strokeDashoffset: "1px" };
  expect(check()).toEqual(gone);
  await view.getByRole("checkbox").click();
  expect(check()).toEqual({ opacity: "1", strokeDashoffset: "0px" });
  await view.getByRole("checkbox").click();
  expect(check()).toEqual(gone);
});
