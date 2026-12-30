import { renderWithProviders } from "@/tests/render";
import { act, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { NoticeToasts } from "./notices";

const DISK_NOTICE = {
  action: { label: "Manage Storage", url: "ms-settings:storagesense" },
  ask: { label: "Find what’s taking up space", prompt: "Find it." },
  body: "820 MB of 223 GB is free.",
  id: "disk-nearly-full-1",
  kind: "disk",
  seen: false,
  severity: "important",
  title: "Your C: drive is almost full",
};

const NOTICE = {
  body: "Sign in again to keep using it.",
  id: "account:1",
  kind: "account",
  seen: false,
  severity: "critical",
  title: "You were signed out",
};

const spies = vi.hoisted(() => ({
  ask: vi.fn(),
  claimToast: vi.fn<() => Promise<boolean>>(),
  warning: vi.fn(),
}));

vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    error: vi.fn(),
    warning: spies.warning,
  }),
}));
vi.mock("@/client/components/window/context", () => ({
  useWindow: () => ({ ask: spies.ask, openScreen: vi.fn() }),
}));
vi.mock("@/client/components/window/tab-groups", () => ({
  useTabGroupActions: () => ({ revealChat: vi.fn() }),
}));
vi.mock("@/client/rpc/client", async () => {
  const query = (name: string) => ({
    experimental_liveOptions: () => ({
      initialData: name === "notices" ? [NOTICE] : [],
      queryFn: () => new Promise(() => undefined),
      queryKey: [name],
    }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      notices: {
        claimToast: { call: spies.claimToast },
        live: { list: query("notices") },
        markSeen: { mutationOptions: () => ({ mutationFn: vi.fn() }) },
      },
      problems: { live: { pending: query("problems") } },
    }),
  };
});

it.each([
  ["toasts a notice still there when its turn is granted", true, 1],
  ["does not toast one resolved while its turn was asked for", false, 0],
])("%s", async (_case, isThere, toasts) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  let grant: (granted: boolean) => void = () => {};
  spies.claimToast.mockReturnValue(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  const { queryClient } = renderWithProviders(<NoticeToasts />);
  await waitFor(() => {
    expect(spies.claimToast).toHaveBeenCalledOnce();
  });
  if (!isThere) {
    act(() => {
      queryClient.setQueryData(["notices"], []);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  await act(async () => {
    grant(true);
    await Promise.resolve();
  });
  expect(spies.warning).toHaveBeenCalledTimes(toasts);
});

it("offers the agent's help from the toast of a disk nearly full", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  spies.warning.mockClear();
  spies.claimToast.mockResolvedValue(true);
  const { queryClient } = renderWithProviders(<NoticeToasts />);
  act(() => {
    queryClient.setQueryData(["notices"], [DISK_NOTICE]);
  });
  await waitFor(() => {
    expect(spies.warning).toHaveBeenCalledWith(
      DISK_NOTICE.title,
      expect.objectContaining({
        action: expect.objectContaining({ label: DISK_NOTICE.ask.label }),
      }),
    );
  });
  // The options the toast was given, of which the action is ours.
  const options = spies.warning.mock.calls.at(-1)?.[1] as {
    action: { onClick: () => void };
  };
  options.action.onClick();
  expect(spies.ask).toHaveBeenCalledWith(DISK_NOTICE.ask.prompt);
});
