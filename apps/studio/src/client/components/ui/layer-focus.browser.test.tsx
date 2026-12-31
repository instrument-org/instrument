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
import {
  RightClickMenu,
  useShowRightClickMenu,
} from "@/client/components/window/right-click-menu";
import { installKeyboardHome, setHomeFocus } from "@/client/lib/keyboard-home";
import { PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  const showMenu = useShowRightClickMenu();
  return (
    <>
      <button
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(event, [
            {
              label: "Edit…",
              run: () => {
                setEditing(true);
              },
            },
          ]);
        }}
        type="button"
      >
        Heading
      </button>
      <RightClickMenu />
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

it.each([
  { menu: "a menu of its own", trigger: "Project" },
  { menu: "the window's menu of rows", trigger: "Heading" },
])(
  "leaves the keyboard in a dialog chosen from $menu, opened over a page",
  async ({ trigger }) => {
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
      await userEvent.click(page.getByRole("button", { name: trigger }), {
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
  },
);

it("gives the keyboard back to the part it was in, and not its screen's home, when frames come before a menu's timer", async () => {
  await renderInBrowser(
    <div data-app-tab-active="">
      <div aria-label="File" data-keyboard-home="" tabIndex={-1}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div aria-label="Table" role="grid" tabIndex={0}>
              Pears
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem>Delete Row</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>
    </div>,
  );
  const table = page.getByRole("grid", { name: "Table" });
  await userEvent.click(table);
  await userEvent.click(table, { button: "right" });
  // Radix gives the keyboard back on a timer, which a busy window runs late.
  const setTimer = window.setTimeout.bind(window);
  const late = vi
    .spyOn(window, "setTimeout")
    .mockImplementation(((run: () => void, ms = 0) =>
      setTimer(run, ms + 100)) as typeof window.setTimeout);
  try {
    await userEvent.click(page.getByRole("menuitem", { name: "Delete Row" }));
    await new Promise((resolve) => setTimer(resolve, 300));
    expect(focusedName()).toBe("Table");
  } finally {
    late.mockRestore();
  }
});

it("keeps a press in a dialog from sending the keyboard to the page behind it", async () => {
  await renderInBrowser(
    <>
      <div data-app-tab-active="">
        <div data-keyboard-home="">
          <button type="button">Behind</button>
        </div>
      </div>
      <Dialog open>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
          <input aria-label="Name" />
          <button type="button">Save</button>
        </DialogContent>
      </Dialog>
    </>,
  );
  const home = document.querySelector("[data-keyboard-home]");
  const field = document.querySelector<HTMLInputElement>('[aria-label="Name"]');
  if (!home || !field) {
    throw new Error("fixture missing");
  }
  const focusHome = vi.fn();
  const forget = setHomeFocus(home, { focus: focusHome, holds: () => false });
  try {
    field.focus();
    // Leaves the keyboard on nothing, as a field turned off while saving does.
    field.disabled = true;
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(document.body);
    });
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await settled();
    expect(focusHome).not.toHaveBeenCalled();
    expect(
      document
        .querySelector('[data-slot="dialog-content"]')
        ?.contains(document.activeElement),
    ).toBe(true);
  } finally {
    forget();
  }
});
