import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EmailLink } from "./email-link";

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn() }));
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => openExternal,
}));

describe("EmailLink", () => {
  // The mail app is the whole answer to a click; copying the address is
  // the menu's Copy Email Address.
  it("opens the mail app on a click and copies nothing", () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    renderWithProviders(<EmailLink email="sam@example.com">Sam</EmailLink>);
    fireEvent.click(screen.getByRole("link", { name: "Sam" }));
    expect(openExternal).toHaveBeenCalledWith("mailto:sam@example.com", {
      addReferral: false,
    });
    expect(writeText).not.toHaveBeenCalled();
  });
});
