import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { AccountRow, RowMenu } from "./app-page-parts";

it("opens an account row's menu on a right-click anywhere on the row", () => {
  renderWithProviders(
    <AccountRow
      end={
        <RowMenu label="More for Pat">
          <DropdownMenuItem>Disconnect</DropdownMenuItem>
        </RowMenu>
      }
      line="Connected"
      title="Pat’s plan"
    />,
  );

  fireEvent.contextMenu(screen.getByText("Connected"));

  expect(screen.getByRole("menuitem", { name: "Disconnect" })).toBeTruthy();
});

it("leaves a right-click alone on a row with no menu", () => {
  renderWithProviders(<AccountRow line="Not connected" title="Pat’s plan" />);

  expect(fireEvent.contextMenu(screen.getByText("Not connected"))).toBe(true);
});
