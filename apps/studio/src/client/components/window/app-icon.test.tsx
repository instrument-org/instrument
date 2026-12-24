import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

import { AppIcon } from "./app-icon";

it("gives way to the app's initial when its own icon doesn't load", () => {
  const { container } = renderWithProviders(
    <AppIcon ground="dialog" icon="x://gone" name="Harbor Tides" plate />,
  );
  const icon = container.querySelector("img");
  expect(icon).not.toBeNull();
  if (icon) {
    fireEvent.error(icon);
  }
  expect(screen.getByLabelText("Harbor Tides").textContent).toBe("H");
});
