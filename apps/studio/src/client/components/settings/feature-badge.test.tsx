import { featuresAtom } from "@/client/atoms/features";
import { type FeatureName } from "@/shared/features";
import { renderWithProviders } from "@/tests/render";
import { installWindowStubs } from "@/tests/window-stubs";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FeatureBadge } from "./feature-badge";
import { SettingsPage } from "./settings-page";

const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@/client/atoms/settings-modal", () => ({ openSettings }));

// Every query stays pending, so developer mode reads as off.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

beforeEach(() => {
  // jsdom lays nothing out, and Settings folds its sidebar when narrow.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1000);
});

afterEach(() => {
  vi.restoreAllMocks();
  openSettings.mockClear();
  installWindowStubs();
});

it("lists Developer without developer mode while a flag of its own is on", () => {
  const { store } = renderWithProviders(
    <SettingsPage
      ask={null}
      onSearch={() => undefined}
      onSection={() => undefined}
      q=""
      section="Computers"
    />,
  );
  const turnOn = (feature: FeatureName) => {
    act(() => {
      store.set(featuresAtom, (features) => ({ ...features, [feature]: true }));
    });
  };
  const developerPage = () =>
    screen.queryByRole("button", { name: "Developer" });

  turnOn("context_ring");
  expect(developerPage()).toBeNull();
  turnOn("other_computers");
  expect(developerPage()).not.toBeNull();
});

it.each([
  ["context_ring", "Labs"],
  ["other_computers", "Dev mode"],
] as const)("opens the switch of %s from its badge, %s", (feature, name) => {
  renderWithProviders(<FeatureBadge feature={feature} />);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(openSettings).toHaveBeenCalledWith({
    setting: `feature:${feature}`,
  });
});
