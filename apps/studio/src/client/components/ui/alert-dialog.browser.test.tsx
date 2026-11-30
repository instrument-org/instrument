import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog";

async function renderQuestion({
  onCancel = () => {},
  onOther = () => {},
  onRemove = () => {},
} = {}) {
  await renderInBrowser(
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
      open
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove it?</AlertDialogTitle>
          <AlertDialogDescription>You can add it again.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onOther} variant="outline">
            Other
          </AlertDialogAction>
          <AlertDialogAction onClick={onRemove} variant="destructive">
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
  );
}

describe("AlertDialog keys", () => {
  it("opens with the keyboard on the dialog and presses the default answer on Return", async () => {
    const onRemove = vi.fn();
    const onOther = vi.fn();
    await renderQuestion({ onOther, onRemove });
    await expect.element(page.getByRole("alertdialog")).toHaveFocus();

    await userEvent.keyboard("{Enter}");

    expect(onRemove).toHaveBeenCalledOnce();
    expect(onOther).not.toHaveBeenCalled();
  });

  it("presses the default answer on Return with the keyboard on Cancel", async () => {
    const onRemove = vi.fn();
    await renderQuestion({ onRemove });
    await userEvent.keyboard("{Tab}");
    await expect
      .element(page.getByRole("button", { name: "Cancel" }))
      .toHaveFocus();

    await userEvent.keyboard("{Enter}");

    expect(onRemove).toHaveBeenCalledOnce();
  });

  it("presses the focused button on Space", async () => {
    const onCancel = vi.fn();
    const onRemove = vi.fn();
    await renderQuestion({ onCancel, onRemove });

    await userEvent.keyboard("{Tab}");
    await userEvent.keyboard(" ");

    expect(onCancel).toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("shows the keys beside the default answer and Cancel only", async () => {
    await renderQuestion();
    const keysOf = (name: string) =>
      page
        .getByRole("button", { name })
        .element()
        .querySelector("[data-slot=kbd-group]")?.textContent;

    expect(keysOf("Remove")).toBeTruthy();
    expect(keysOf("Cancel")).toBe("Esc");
    expect(keysOf("Other")).toBeUndefined();
  });
});
