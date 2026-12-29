import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { SiteMark } from "./site-mark";

it("shows the site's icon for a host with none, and a globe for a site with none", () => {
  const { container } = renderWithProviders(
    <SiteMark
      domain="bakery.example"
      hosts={["files.bakery.example"]}
      url="https://files.bakery.example"
    />,
  );
  const icon = () => container.querySelector("img");
  expect(icon()?.alt).toBe("Favicon for files.bakery.example");
  fireEvent.error(icon()!);
  expect(icon()?.alt).toBe("Favicon for bakery.example");
  fireEvent.error(icon()!);
  expect(icon()).toBeNull();
  expect(container.querySelector("svg")).not.toBeNull();
  // The globe names no site, so a screen reader is not told of one.
  expect(screen.queryByRole("img")).toBeNull();
  expect(container.textContent).toBe("");
});
