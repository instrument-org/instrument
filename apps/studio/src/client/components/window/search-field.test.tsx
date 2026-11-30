import { NoSearchResults } from "@/client/components/window/search-field";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

it("offers Clear search under the line of a search that found nothing", () => {
  const onClear = vi.fn();
  renderWithProviders(
    <NoSearchResults onClear={onClear}>Nothing matches “zzq”.</NoSearchResults>,
  );
  expect(screen.getByText("Nothing matches “zzq”.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(onClear).toHaveBeenCalledOnce();
});
