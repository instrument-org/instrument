import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInBrowser } from "../../../tests/render-browser";
import { DeveloperVersion } from "./developer-version";

const answers = vi.hoisted((): { current: Record<string, unknown> } => ({
  current: {},
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: () => (async function* () {})(),
      mutate: () => null,
      query: (path) => answers.current[path] ?? null,
    },
  ),
}));

vi.mock("@/client/components/setup/use-setup-state", () => ({
  useIsSetupUp: () => false,
}));

let uninstall: () => void = () => {};

afterEach(() => {
  uninstall();
});

beforeEach(() => {
  uninstall = installKeyboardHome();
  answers.current = {
    "captures.list": [],
    "debug.getAppEnvironment": {
      isPackaged: true,
      userDataPath: "/data/Instrument",
    },
    "preferences.getAppVersion": { version: "3.1.17" },
    "preferences.platformApiServer": { label: undefined },
    "utils.exceptionEvents": [],
    "utils.live.exceptions": { total: 0, version: 0 },
    "workspaces.current": { name: "Instrument", pinned: false },
  };
});

describe("DeveloperVersion", () => {
  it("shows the version alone while nothing is unusual", async () => {
    const screen = await renderInBrowser(<DeveloperVersion />);
    const version = screen.getByRole("button", { name: "Version 3.1.17" });
    await expect.element(version).toHaveTextContent("3.1.17");
  });

  it("counts the app's errors before the version, and names another API server in its menu", async () => {
    answers.current["preferences.platformApiServer"] = { label: "Staging" };
    answers.current["utils.live.exceptions"] = { total: 2, version: 1 };
    const screen = await renderInBrowser(<DeveloperVersion />);
    const version = screen.getByRole("button", {
      name: "Version 3.1.17, 2 errors, staging API server",
    });
    await expect.element(version).toHaveTextContent("23.1.17");
    await version.click();
    await expect
      .element(screen.getByRole("menuitem", { name: "2 Errors" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("menuitem", { name: "API Server staging" }))
      .toBeVisible();
  });

  it.each([
    { item: "2 Errors", shows: "Copy all" },
    { item: /^Captures/, shows: /to capture the window\.$/ },
  ])("keeps $item open once picked from the menu", async ({ item, shows }) => {
    answers.current["utils.live.exceptions"] = { total: 2, version: 1 };
    const screen = await renderInBrowser(
      <div data-app-tab-active style={{ paddingTop: 500 }}>
        <textarea aria-label="Composer" data-keyboard-home="0" />
        <DeveloperVersion />
      </div>,
    );
    await screen.getByRole("textbox", { name: "Composer" }).click();
    await screen.getByRole("button", { name: /^Version/ }).click();
    await screen.getByRole("menuitem", { name: item }).click();
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(screen.getByText(shows)).toBeVisible();
    // The composer takes a keyboard left on nothing a frame or two later.
    for (let frame = 0; frame < 5; frame += 1) {
      await new Promise(requestAnimationFrame);
    }
    await expect.element(screen.getByText(shows)).toBeVisible();
  });
});
