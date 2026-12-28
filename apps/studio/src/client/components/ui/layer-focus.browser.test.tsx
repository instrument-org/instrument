import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/client/components/ui/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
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
  const [isRenaming, setRenaming] = useState(false);
  return (
    <>
      <textarea aria-label="Prompt" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button">Chat menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Copy</DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setRenaming(true);
            }}
          >
            Rename…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog onOpenChange={setRenaming} open={isRenaming}>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button">Details</button>
        </PopoverTrigger>
        <PopoverContent>
          <button type="button">Inside</button>
        </PopoverContent>
      </Popover>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button">Row</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem>Open</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <Select defaultValue="list">
        <SelectTrigger aria-label="View">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="list">List</SelectItem>
          <SelectItem value="grid">Grid</SelectItem>
        </SelectContent>
      </Select>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <button type="button">Sign out</button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Sign out?</AlertDialogTitle>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

it("gives the keyboard back to where it was before a menu, popover, select or dialog opened", async () => {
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

  await userEvent.click(page.getByRole("button", { name: "Row" }), {
    button: "right",
  });
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Prompt");

  await userEvent.click(page.getByRole("combobox", { name: "View" }));
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Prompt");

  await userEvent.click(page.getByRole("combobox", { name: "View" }));
  await userEvent.click(page.getByRole("option", { name: "Grid" }));
  await settled();
  expect(focusedName()).toBe("Prompt");

  // A dialog chosen from a menu goes back to where the menu was opened from.
  await userEvent.click(page.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Rename…" }));
  await settled();
  expect(focusedName()).toBe("Name");
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(focusedName()).toBe("Prompt");

  await userEvent.click(page.getByRole("button", { name: "Sign out" }));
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

function PageScreen() {
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      <webview aria-label="Page" tabIndex={0} {...{ [PAGE_ON_SCREEN]: "" }} />
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button">Project</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            onSelect={() => {
              setEditing(true);
            }}
          >
            Edit…
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <Dialog onOpenChange={setEditing} open={isEditing}>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>
    </>
  );
}

it("leaves the keyboard in a dialog chosen from a right-click menu opened over a page", async () => {
  // The window hears no event as a page takes the keyboard, so a dialog's
  // focus trap can't take it back.
  const isPage = (target: EventTarget | null) =>
    target instanceof Element && target.tagName === "WEBVIEW";
  const muffle = (event: FocusEvent) => {
    if (isPage(event.target) || isPage(event.relatedTarget)) {
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener("focusin", muffle, true);
  window.addEventListener("focusout", muffle, true);
  try {
    await renderInBrowser(<PageScreen />);
    document.querySelector<HTMLElement>("webview")?.focus();
    expect(focusedName()).toBe("Page");
    await userEvent.click(page.getByRole("button", { name: "Project" }), {
      button: "right",
    });
    await userEvent.click(page.getByRole("menuitem", { name: "Edit…" }));
    await settled();
    expect(focusedName()).toBe("Name");
    await userEvent.keyboard("{Escape}");
    await settled();
    expect(focusedName()).toBe("Page");
  } finally {
    window.removeEventListener("focusin", muffle, true);
    window.removeEventListener("focusout", muffle, true);
  }
});
