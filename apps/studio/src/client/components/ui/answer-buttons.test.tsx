import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { CancelButton, DefaultButton } from "./answer-buttons";
import { Checkbox } from "./checkbox";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

function renderDialog(onDefault: () => void) {
  renderWithProviders(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Clear history</DialogTitle>
        <Checkbox aria-label="Files" />
        <CancelButton>Cancel</CancelButton>
        <DefaultButton onClick={onDefault}>Clear</DefaultButton>
      </DialogContent>
    </Dialog>,
  );
}

it("opens with the keyboard on the dialog, not its first control", () => {
  renderDialog(vi.fn());
  expect(document.activeElement).toBe(screen.getByRole("dialog"));
});

it.each(["dialog", "checkbox", "button"] as const)(
  "presses the default answer on Return with the keyboard on the %s",
  (role) => {
    const onDefault = vi.fn();
    renderDialog(onDefault);
    const [held] = screen.getAllByRole(role);
    if (!held) {
      throw new Error(`no ${role}`);
    }
    held.focus();
    fireEvent.keyDown(held, { key: "Enter" });
    expect(onDefault).toHaveBeenCalledTimes(1);
  },
);
