import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";

function Fruit({
  defaultValue,
  onSelect = () => {},
}: {
  defaultValue?: string;
  onSelect?: (value: string) => void;
}) {
  return (
    <Command defaultValue={defaultValue} label="Fruit">
      <CommandInput placeholder="Find a fruit" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        <CommandGroup heading="Trees">
          <CommandItem onSelect={onSelect} value="Apple">
            Apple
          </CommandItem>
          <CommandItem disabled onSelect={onSelect} value="Blood Orange">
            Blood Orange
          </CommandItem>
          <CommandItem onSelect={onSelect} value="Cherry">
            Cherry
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Vines">
          <CommandItem onSelect={onSelect} value="Grape">
            Grape
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

const lit = () =>
  [...document.querySelectorAll('[role="option"][aria-selected="true"]')].map(
    (option) => option.textContent,
  );
const shown = () =>
  [...document.querySelectorAll('[role="option"]')].map(
    (option) => option.textContent,
  );
const field = () => page.getByRole("combobox", { name: "Fruit" });

describe("Command", () => {
  it("lights the first item and names it to the field", async () => {
    await renderInBrowser(<Fruit />);

    await expect.poll(lit).toEqual(["Apple"]);
    const option = page.getByRole("option", { name: "Apple" }).element();
    expect(field().element().getAttribute("aria-activedescendant")).toBe(
      option.id,
    );
    expect(field().element().getAttribute("aria-controls")).toBe(
      page.getByRole("listbox", { name: "Suggestions" }).element().id,
    );
  });

  it("lights the item it was given as the list comes up", async () => {
    await renderInBrowser(<Fruit defaultValue="Grape" />);

    await expect.poll(lit).toEqual(["Grape"]);
  });

  it("moves the light with the arrows past a disabled item, stopping at each end", async () => {
    await renderInBrowser(<Fruit />);
    await userEvent.click(field());

    await userEvent.keyboard("{ArrowDown}");
    expect(lit()).toEqual(["Cherry"]);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(lit()).toEqual(["Grape"]);
    await userEvent.keyboard("{ArrowUp}");
    expect(lit()).toEqual(["Cherry"]);
    await userEvent.keyboard("{Home}{ArrowUp}");
    expect(lit()).toEqual(["Apple"]);
    await userEvent.keyboard("{End}");
    expect(lit()).toEqual(["Grape"]);
    await userEvent.keyboard("{Control>}p{/Control}");
    expect(lit()).toEqual(["Cherry"]);
    await userEvent.keyboard("{Control>}n{/Control}");
    expect(lit()).toEqual(["Grape"]);
  });

  it("picks the lit item on Return and a pressed one on a click", async () => {
    const onSelect = vi.fn();
    await renderInBrowser(<Fruit onSelect={onSelect} />);
    await userEvent.click(field());

    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onSelect.mock.calls).toEqual([["Cherry"]]);
    await userEvent.click(page.getByRole("option", { name: "Grape" }));
    expect(onSelect.mock.calls).toEqual([["Cherry"], ["Grape"]]);
    await userEvent.click(page.getByRole("option", { name: "Blood Orange" }), {
      force: true,
    });
    expect(onSelect.mock.calls).toEqual([["Cherry"], ["Grape"]]);
  });

  it("lights the item the pointer moves onto", async () => {
    await renderInBrowser(<Fruit />);

    await userEvent.hover(page.getByRole("option", { name: "Grape" }));
    await expect.poll(lit).toEqual(["Grape"]);
  });

  it("keeps the items the typed words find, lights the first, and drops an empty group", async () => {
    await renderInBrowser(<Fruit />);
    await userEvent.click(field());
    await userEvent.keyboard("{End}");

    await userEvent.keyboard("ch");
    await expect.poll(shown).toEqual(["Cherry"]);
    expect(lit()).toEqual(["Cherry"]);
    expect(
      page.getByText("Vines").query()?.closest('[data-slot="command-group"]'),
    ).not.toBeVisible();
    await expect.element(page.getByText("Trees")).toBeVisible();
    await expect.element(page.getByText("Nothing matches.")).not.toBeVisible();

    // A second word of a name finds it by its start, as names are found in
    // the rest of the app.
    await userEvent.clear(field());
    await userEvent.keyboard("ora");
    await expect.poll(shown).toEqual(["Blood Orange"]);

    await userEvent.clear(field());
    await userEvent.keyboard("zz");
    await expect.poll(shown).toEqual([]);
    await expect.element(page.getByText("Nothing matches.")).toBeVisible();

    await userEvent.clear(field());
    await expect
      .poll(shown)
      .toEqual(["Apple", "Blood Orange", "Cherry", "Grape"]);
    expect(lit()).toEqual(["Apple"]);
  });

  it("leaves every item in for a caller that filters, and follows its text", async () => {
    function Held() {
      const [text, setText] = useState("zz");
      return (
        <Command shouldFilter={false}>
          <CommandInput onValueChange={setText} value={text} />
          <CommandList>
            <CommandItem value="Apple">Apple</CommandItem>
            {text === "" ? (
              <CommandItem value="Grape">Grape</CommandItem>
            ) : null}
          </CommandList>
          <button
            onClick={() => {
              setText("");
            }}
            type="button"
          >
            Clear
          </button>
        </Command>
      );
    }
    await renderInBrowser(<Held />);

    await expect.poll(shown).toEqual(["Apple"]);
    await userEvent.click(page.getByRole("button", { name: "Clear" }));
    await expect.poll(shown).toEqual(["Apple", "Grape"]);
    expect(page.getByRole("combobox").element()).toHaveValue("");
    expect(lit()).toEqual(["Apple"]);
  });

  it("lights the first item left when the lit one goes", async () => {
    function Going() {
      const [hasApple, setHasApple] = useState(true);
      return (
        <Command>
          <CommandList>
            {hasApple ? <CommandItem value="Apple">Apple</CommandItem> : null}
            <CommandItem value="Grape">Grape</CommandItem>
          </CommandList>
          <button
            onClick={() => {
              setHasApple(false);
            }}
            type="button"
          >
            Eat
          </button>
        </Command>
      );
    }
    await renderInBrowser(<Going />);

    await expect.poll(lit).toEqual(["Apple"]);
    await userEvent.click(page.getByRole("button", { name: "Eat" }));
    await expect.poll(lit).toEqual(["Grape"]);
  });
});

describe("CommandList", () => {
  it("gives a list of a fixed height to a scroller inside it", async () => {
    await renderInBrowser(
      <Command>
        <CommandList className="h-96 max-h-none! overflow-hidden!">
          <div className="h-full overflow-y-auto" data-testid="scroller">
            {Array.from({ length: 50 }, (_, index) => (
              <div className="h-9" key={index}>
                Row {index}
              </div>
            ))}
          </div>
        </CommandList>
      </Command>,
    );

    const scroller = page.getByTestId("scroller").element();
    expect(scroller.clientHeight).toBe(384);
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
  });
});
