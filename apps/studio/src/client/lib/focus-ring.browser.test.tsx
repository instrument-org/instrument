import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/client/components/ui/dialog";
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

/** What has the keyboard, and whether a ring is drawn on it. */
function focused() {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) {
    return "nothing";
  }
  const style = getComputedStyle(element);
  const isRinged = style.outlineStyle !== "none" || style.boxShadow !== "none";
  const name = element.getAttribute("aria-label") ?? element.textContent;
  return `${name}${isRinged ? " (ringed)" : ""}`;
}

function Screen() {
  return (
    <>
      <input aria-label="Address" />
      <Popover>
        <PopoverTrigger asChild>
          <button type="button">Site</button>
        </PopoverTrigger>
        <PopoverContent>
          <button type="button">Connection is secure</button>
        </PopoverContent>
      </Popover>
      <Dialog>
        <DialogTrigger asChild>
          <button type="button">About</button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>About</DialogTitle>
          <p>Version 2</p>
        </DialogContent>
      </Dialog>
    </>
  );
}

it("rings only what the keyboard moved to, and a text field", async () => {
  await renderInBrowser(<Screen />);

  // Clicked open, with the keyboard on nothing, then in a field.
  await userEvent.click(page.getByRole("button", { name: "Site" }));
  await settled();
  expect(focused()).toBe("Connection is secure");
  // An arrow key rings what already has the keyboard.
  await userEvent.keyboard("{ArrowDown}");
  expect(focused()).toBe("Connection is secure (ringed)");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(page.getByRole("textbox", { name: "Address" }));
  expect(focused()).toBe("Address (ringed)");
  await userEvent.click(page.getByRole("button", { name: "About" }));
  await settled();
  expect(focused()).toBe("Close");
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focused()).toBe("Address (ringed)");

  // Moved to with Tab: rings until the next click.
  await userEvent.keyboard("{Tab}");
  expect(focused()).toBe("Site (ringed)");
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(focused()).toBe("Connection is secure (ringed)");
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focused()).toBe("Site (ringed)");
  // A press that leaves the keyboard where it is.
  window.dispatchEvent(new PointerEvent("pointerdown"));
  expect(focused()).toBe("Site");
  await userEvent.click(page.getByRole("button", { name: "About" }));
  await settled();
  expect(focused()).toBe("Close");
});
