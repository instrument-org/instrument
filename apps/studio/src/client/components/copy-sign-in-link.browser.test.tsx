// "Copy the sign-in link" stays hidden while the browser has the sign-in and
// shows once the person comes back to the app with it still open.
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInBrowser } from "../../tests/render-browser";
import { PASTE_SIGN_IN_LINK, useCopySignInLink } from "./copy-sign-in-link";

const { copy } = vi.hoisted(() => ({
  copy: vi.fn((_input: unknown) => Promise.resolve(true)),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    signInLink: { copy: { call: copy } },
  }),
}));

function Waiting() {
  const signInLink = useCopySignInLink("chatgpt", true);
  return (
    <div>
      <p>
        {signInLink.copied
          ? PASTE_SIGN_IN_LINK
          : "Finish signing in with ChatGPT in your browser"}
      </p>
      {signInLink.link}
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  copy.mockClear();
});

describe("useCopySignInLink", () => {
  it("shows the link on coming back, and keeps it once copied", async () => {
    const start = Date.now();
    const screen = await renderInBrowser(<Waiting />);
    const link = screen.getByRole("button", { name: "Copy the sign-in link" });

    // Back at once, as when the browser never took the front.
    window.dispatchEvent(new Event("focus"));
    await expect.element(link).not.toBeInTheDocument();

    vi.spyOn(Date, "now").mockReturnValue(start + 4000);
    window.dispatchEvent(new Event("focus"));
    await expect.element(link).toBeVisible();

    await link.click();
    expect(copy).toHaveBeenCalledWith({ provider: "chatgpt" });
    await expect.element(screen.getByText(PASTE_SIGN_IN_LINK)).toBeVisible();
    await expect.element(link).toBeVisible();
  });
});
