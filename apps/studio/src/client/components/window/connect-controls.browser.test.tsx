// An app's sign-in can copy its link for a browser of the person's choosing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { renderInBrowser } from "../../../tests/render-browser";
import { installWindowStubs } from "../../../tests/window-stubs";
import { ConnectControls } from "./connect-controls";

const SIGN_IN_URL = "https://auth.example.com/authorize?state=abc";

/** What each query or mutation answers, by its path under `rpcClient`. */
const ANSWERS: Record<string, unknown> = {
  "apps.live.list": {
    apps: [
      {
        credentialOrigin: "https://mcp.example.com",
        slug: "notes",
        status: "signed-out",
      },
    ],
  },
  "apps.startOAuth": { status: "started", url: SIGN_IN_URL },
};

/** Each mutation run, by its path, with its input. */
const mutations: { input: unknown; path: string }[] = [];

/** Any `rpcClient` path, answering from `ANSWERS` and recording mutations. */
function rpcPath(path: string[]): unknown {
  const key = path.join(".");
  const options = () => ({
    queryFn: () => ANSWERS[key] ?? null,
    queryKey: path,
  });
  const end: Record<string, unknown> = {
    call: () => new Promise(() => {}),
    experimental_liveOptions: options,
    mutationOptions: (extra: object = {}) => ({
      ...extra,
      mutationFn: (input: unknown) => {
        mutations.push({ input, path: key });
        return Promise.resolve(ANSWERS[key]);
      },
    }),
    queryOptions: options,
  };
  return new Proxy(end, {
    get: (target, name) =>
      typeof name === "string" && name in target
        ? target[name]
        : rpcPath([...path, String(name)]),
  });
}

vi.mock("@/client/rpc/client", () => ({ rpcClient: rpcPath([]) }));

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
      page.getByRole("menuitem", { name: "Copy sign-in link" }),
    );
    await expect.poll(() => writeText.mock.calls).toEqual([[SIGN_IN_URL]]);
    expect(
      mutations.find((call) => call.path === "apps.startOAuth")?.input,
    ).toMatchObject({ opensIn: "external", slug: "notes" });
  });
});
