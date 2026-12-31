import { startMessageIn } from "@/client/atoms/prompt-value";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { renderInBrowser } from "@/tests/render-browser";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { PromptEditor, type PromptEditorRef } from "./prompt-editor";

let uninstall: () => void;
beforeEach(() => {
  uninstall = installKeyboardHome();
});
afterEach(() => {
  uninstall();
});

it("types on after a line a menu opened with the pointer put in an empty box", async () => {
  const box = createRef<PromptEditorRef>();
  await renderInBrowser(
    <div data-app-tab-active="">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button">Schedule menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            onSelect={() => {
              if (box.current) {
                startMessageIn(box.current, "Change the schedule:");
              }
            }}
          >
            Change Schedule…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div data-keyboard-home="">
        <PromptEditor
          apps={[]}
          autoFocus
          bounds={null}
          defaultValue=""
          disabled={false}
          onChange={vi.fn()}
          onPaste={() => false}
          onSubmit={() => undefined}
          ref={box}
          skills={[]}
        />
      </div>
    </div>,
  );
  const words = document.querySelector<HTMLElement>(".prompt-editor");
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(words);
  });

  await userEvent.click(page.getByRole("button", { name: "Schedule menu" }));
  await userEvent.click(
    page.getByRole("menuitem", { name: "Change Schedule…" }),
  );
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(words);
  });
  await userEvent.keyboard("Weekly");

  expect(box.current?.getValue()).toBe("Change the schedule: Weekly");
});
