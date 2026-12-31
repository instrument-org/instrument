import { type GuestSignIn, type PageDialog } from "@/shared/browser";
import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { rpcClient } from "@/client/rpc/client";
import { SignInSheet } from "./browser-guest-security";
import { PageDialogOver } from "./browser-page-dialog";
import { ForgetTypedAnswers } from "./typed-answers";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      answerSignIn: {
        mutationOptions: () => ({ mutationFn: () => Promise.resolve() }),
      },
    },
  }),
}));

const targetId = browserTargetOf(StoreId.newTabId());
const signIn: GuestSignIn = {
  id: "1",
  proxy: false,
  realm: "beds",
  site: "garden.example",
  targetId,
  trustworthy: true,
};
const dialog: PageDialog = {
  defaultValue: "Peas",
  id: "1",
  kind: "prompt",
  message: "What to plant?",
  site: "garden.example",
  targetId,
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
    },
  );
});

/** The window, with the tab the boxes are over up or behind another. */
function Tabs({ isUp }: { isUp: boolean }) {
  return (
    <>
      <ForgetTypedAnswers />
      {isUp && (
        <>
          <SignInSheet signIn={signIn} />
          <PageDialogOver dialog={dialog} inFloatingHost isVisible />
        </>
      )}
    </>
  );
}

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const values = () =>
  ["Username", "Password", "What to plant?"].map((name) => field(name).value);

it("keeps what is typed in a page's boxes behind another tab until the page stops waiting", async () => {
  const { queryClient, rerender } = renderWithProviders(<Tabs isUp />);
  const waiting = (isWaiting: boolean) =>
    act(async () => {
      queryClient.setQueryData(
        rpcClient.browser.live.signIns.experimental_liveKey(),
        isWaiting ? [signIn] : [],
      );
      queryClient.setQueryData(
        rpcClient.browser.live.pageDialogs.experimental_liveKey(),
        isWaiting ? [dialog] : [],
      );
      await Promise.resolve();
    });
  await waiting(true);
  const typed = ["sam", "rows of beans", "Beans"];
  for (const [index, name] of [
    "Username",
    "Password",
    "What to plant?",
  ].entries()) {
    fireEvent.change(field(name), { target: { value: typed[index] } });
  }

  rerender(<Tabs isUp={false} />);
  rerender(<Tabs isUp />);
  expect(values()).toEqual(typed);

  rerender(<Tabs isUp={false} />);
  await waiting(false);
  rerender(<Tabs isUp />);
  expect(values()).toEqual(["", "", "Peas"]);
});

it("leaves no sent password in the window's mutations", async () => {
  const { queryClient, unmount } = renderWithProviders(<Tabs isUp />);
  fireEvent.change(field("Password"), { target: { value: "rows of beans" } });
  fireEvent.click(screen.getByRole("button", { name: /Sign in/ }));
  expect(queryClient.getMutationCache().getAll()).toHaveLength(1);
  unmount();
  await vi.waitFor(() => {
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });
});
