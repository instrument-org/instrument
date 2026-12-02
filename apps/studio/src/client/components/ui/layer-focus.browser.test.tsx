import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

let uninstall: () => void;
beforeEach(() => {
  uninstall = installKeyboardHome();
});
afterEach(() => {
  uninstall();
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
const focusedName = () =>
  document.activeElement?.getAttribute("aria-label") ??
  document.activeElement?.textContent;

function Screen() {
  return (
    <>
      <textarea aria-label="Prompt" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button">Chat menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Copy</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button">Details</button>
        </PopoverTrigger>
        <PopoverContent>
          <button type="button">Inside</button>
        </PopoverContent>
      </Popover>
    </>
  );
}

it("gives the keyboard back to where it was before a menu or popover opened", async () => {
  await renderInBrowser(<Screen />);
  const prompt = page.getByRole("textbox", { name: "Prompt" });
  await userEvent.click(prompt);

  // Opened with the pointer: the keyboard goes back to the prompt, picked or dismissed.
  await userEvent.click(page.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Copy" }));
  await settled();
  expect(focusedName()).toBe("Prompt");

  await userEvent.click(page.getByRole("button", { name: "Chat menu" }));
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Prompt");

  await userEvent.click(page.getByRole("button", { name: "Details" }));
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Prompt");

  // Opened from the keyboard: back to the trigger it was opened from.
  await userEvent.keyboard("{Tab}");
  expect(focusedName()).toBe("Chat menu");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Chat menu");
});
