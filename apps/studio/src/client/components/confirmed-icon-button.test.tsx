import { TooltipProvider } from "@/client/components/ui/tooltip";
import { renderWithProviders } from "@/tests/render";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { ConfirmedIconButton } from "./confirmed-icon-button";

it("shows its check only once the work has finished", async () => {
  let finish = () => {};
  const work = new Promise<void>((resolve) => {
    finish = resolve;
  });
  renderWithProviders(
    <TooltipProvider>
      <ConfirmedIconButton
        icon={CopyIcon}
        onClick={() => work}
        tooltip="Copy"
      />
    </TooltipProvider>,
  );
  const button = screen.getByRole("button");
  const before = button.innerHTML;

  await act(async () => {
    fireEvent.click(button);
  });
  expect(button.innerHTML).toBe(before);

  await act(async () => {
    finish();
    await work;
  });
  expect(button.innerHTML).not.toBe(before);
});
