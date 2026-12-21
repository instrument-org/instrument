import { afterEach, describe, expect, it } from "vitest";

import { computerCommandsText } from "../create-bash-env";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { commandRefusal } from "./cli";

const before = getWorkspaceConfig();

afterEach(() => {
  setWorkspaceConfig(before);
});

function flag(on: boolean) {
  setWorkspaceConfig({
    ...before,
    isFeatureOn: (feature) => on && feature === "run_cards",
  });
}

describe("the run cards flag", () => {
  it("leaves the card out of what the chat is told, and refuses it, while off", () => {
    flag(false);
    expect(computerCommandsText()).not.toContain("card run");
    expect(commandRefusal("card", "chat")).toBe(
      "card.run is not available on this computer.",
    );
  });

  it("tells the chat of the card, and takes it, while on", () => {
    flag(true);
    expect(computerCommandsText()).toContain("instrument card run");
    expect(commandRefusal("card", "chat")).toBeUndefined();
  });
});
