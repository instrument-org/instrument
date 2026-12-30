import { renderWithProviders } from "@/tests/render";
import {
  type BrowserExtension,
  type ExtensionElsewhere,
} from "@/shared/browser-extensions";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ExtensionsPage } from "./extensions-page";

const { add, elsewhere, setAdBlockingPinned, setPinned } = vi.hoisted(() => ({
  add: vi.fn((_input: unknown) => null),
  elsewhere: { extensions: [] as ExtensionElsewhere[] },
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
  useExtensionsElsewhere: () => elsewhere.extensions,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) =>
        route === "browserExtensions.add" ? add(input) : undefined,
    },
  ),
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

  it("adds an extension that is on another computer from its row there, and has no such rows without one", async () => {
    elsewhere.extensions = [{ icon: null, id: "clipper", name: "Clipper" }];
    const { unmount } = renderWithProviders(<ExtensionsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Add Clipper" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalledWith({ id: "clipper" });
    });
    unmount();

    elsewhere.extensions = [];
    renderWithProviders(<ExtensionsPage />);
    expect(
      screen.queryByRole("heading", { name: "On your other computers" }),
    ).toBeNull();
  });
});
