// An app's sign-in can copy its link for a browser of the person's choosing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { renderInBrowser } from "../../../tests/render-browser";
import { installWindowStubs } from "../../../tests/window-stubs";
import { ConnectControls } from "./connect-controls";

const SIGN_IN_URL = "https://auth.example.com/authorize?state=abc";

/** What each query or mutation answers, by its path under `rpcClient`. */
const ANSWERS: Record<string, unknown> = {
  "workspace.apps.live.list": {
    apps: [
      {
        credentialOrigin: "https://mcp.example.com",
        slug: "notes",
        status: "signed-out",
      },
    ],
  },
  "workspace.apps.startOAuth": { status: "started", url: SIGN_IN_URL },
};

/** Each mutation run, by its path, with its input. */
const mutations: { input: unknown; path: string }[] = [];

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (path, input) => {
        mutations.push({ input, path });
        return ANSWERS[path] ?? null;
      },
      query: (path) => ANSWERS[path] ?? null,
    },
  ),
}));

afterEach(() => {
  mutations.length = 0;
  installWindowStubs();
});

describe("ConnectControls", () => {
  it("copies an app's sign-in link and waits for it", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    const screen = await renderInBrowser(
      <ConnectControls kind="sign-in" name="Notes" slug="notes" />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Other ways to sign in" }),
    );
    await userEvent.click(
      page.getByRole("menuitem", { name: "Copy Sign-in Link" }),
    );
    await expect.poll(() => writeText.mock.calls).toEqual([[SIGN_IN_URL]]);
    expect(
      mutations.find((call) => call.path === "workspace.apps.startOAuth")
        ?.input,
    ).toMatchObject({ opensIn: "external", slug: "notes" });
  });
});
