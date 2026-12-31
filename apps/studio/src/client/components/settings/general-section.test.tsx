import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GeneralSection } from "./general-section";

const workspace = vi.hoisted(() => ({
  isOn: true as boolean | undefined,
  isUp: true,
  listeners: new Set<() => void>(),
  set: vi.fn<(input: unknown) => unknown>(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
// Rows that need the window's theme and microphones, which nothing here reads.
vi.mock("@/client/components/theme-toggle", () => ({
  ThemeSegments: () => null,
}));
vi.mock("@/client/components/settings/dictation-settings", () => ({
  DictationSettings: () => null,
}));
vi.mock("@/client/components/settings/listen-settings", () => ({
  ListenSettings: () => null,
}));
vi.mock("@/client/lib/toast", () => ({ toast }));
vi.mock("@/client/rpc/client", async () => ({
  isWorkspaceUp: () => workspace.isUp,
  onWorkspaceUpChange: (listener: () => void) => {
    workspace.listeners.add(listener);
    return () => workspace.listeners.delete(listener);
  },
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) =>
        route === "workspace.settings.setSuggestNextMessage"
          ? workspace.set(input)
          : null,
      query: (route) =>
        route === "workspace.settings.live.suggestNextMessage"
          ? workspace.isOn
          : null,
    },
  ),
}));

const findSwitch = () =>
  screen.findByRole("switch", { name: /^Suggest a next message/ });

beforeEach(() => {
  workspace.isUp = true;
  workspace.isOn = true;
  workspace.listeners.clear();
  workspace.set.mockReset();
  toast.error.mockClear();
});

describe("Suggest a next message", () => {
  it("shows the last value while the workspace is away, and can't be changed until it is back", async () => {
    renderWithProviders(<GeneralSection />);
    const toggle = await findSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    const goes = (isUp: boolean) => {
      act(() => {
        workspace.isUp = isUp;
        for (const listener of workspace.listeners) {
          listener();
        }
      });
    };

    goes(false);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.hasAttribute("disabled")).toBe(true);

    goes(true);
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(workspace.set).toHaveBeenCalledWith({ enabled: false });
    });
  });

  it("says a change that did not save, and shows what stands", async () => {
    workspace.set.mockRejectedValue(new Error("the store cannot open"));
    renderWithProviders(<GeneralSection />);
    const toggle = await findSwitch();
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Couldn’t change that setting",
        expect.anything(),
      );
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });
});
