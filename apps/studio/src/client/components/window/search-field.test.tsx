import { NoSearchResults } from "@/client/components/window/search-field";
import { noResultsFor } from "@/client/lib/no-results";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

it("offers Clear search under the line of a search that found nothing", () => {
  const onClear = vi.fn();
  renderWithProviders(<NoSearchResults onClear={onClear} words=" zzq " />);
  expect(screen.getByText("No results for “zzq”")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(onClear).toHaveBeenCalledOnce();
});

it("says the one no-results line, with the words searched for when there are any", () => {
  expect([noResultsFor("zzzq"), noResultsFor("  ")]).toMatchInlineSnapshot(`
    [
      "No results for “zzzq”",
      "No results",
    ]
  `);
});
