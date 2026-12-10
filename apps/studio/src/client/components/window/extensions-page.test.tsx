import { renderWithProviders } from "@/tests/render";
import { type BrowserExtension } from "@/shared/browser-extensions";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ExtensionsPage } from "./extensions-page";

const { setAdBlockingPinned, setPinned } = vi.hoisted(() => ({
  setAdBlockingPinned: vi.fn(),
  setPinned: vi.fn(),
}));

const PASSWORDS: BrowserExtension = {
  connection: null,
  description: "Fill passwords on any site.",
  desktopApp: null,
  enabled: true,
  icon: null,
  id: "passwords",
  name: "Passwords",
  notWorking: null,
  optionsPage: null,
  pinned: false,
  stepsCardUp: false,
  unsupported: [],
  update: null,
  version: "1.0",
  withoutDesktopApp: false,
};

vi.mock("./browser-extensions", async (importOriginal) => ({
  ...(await importOriginal()),
  ExtensionIcon: () => null,
  useBrowserExtensions: () => [PASSWORDS],
  useExtensionActions: () => ({ setPinned }),
}));
vi.mock("./ad-blocking", () => ({
  useAdBlocking: () => ({
    listsUpdatedAt: null,
    offSites: [],
    on: true,
    pinned: true,
    stepsCardUp: false,
    setPinned: setAdBlockingPinned,
  }),
}));

describe("ExtensionsPage", () => {
  it("pins and unpins each row's button in the bar from the pin before its switch", () => {
    renderWithProviders(<ExtensionsPage />);

    // Ad blocking's shield is in the bar; the extension's button is not.
    fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    expect(setAdBlockingPinned).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(setPinned).toHaveBeenCalledWith(PASSWORDS, true);
  });
});
