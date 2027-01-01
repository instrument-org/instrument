// The plans' connects (ChatGPT, Claude, Grok) are the window's: a surface
// leaving mid-sign-in ends nothing, so the plan check and the default model
// still run in main, and the answer goes to the window's toast
// (`ConnectAnswers`). A surface still up takes its own answer.
import { defaultModelModalAtom } from "@/client/atoms/default-model-modal";
import { ConnectAnswers } from "@/client/components/studio-modals/connect-answers";
import { renderWithDefaultStore } from "@/tests/render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { held, rpc, toast } = vi.hoisted(() => {
  /** A call that answers when the test says. */
  const answerLater = () => {
    let resolve!: (value: unknown) => void;
    const promise = new Promise<unknown>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  const status = (key: string) => ({
    experimental_liveOptions: () => ({
      queryFn: () => ({ accounts: [] }),
      queryKey: [key],
    }),
  });
  return {
    held: answerLater,
    rpc: {
      accountCheck: {
        cancel: { call: vi.fn(() => Promise.resolve()) },
        connect: { call: vi.fn() },
      },
      workspace: {
        grokAccount: {
          cancelSignIn: { call: vi.fn(() => Promise.resolve()) },
          live: { status: status("grok") },
          signIn: { call: vi.fn() },
        },
        chatgptAccount: {
          cancelSignIn: { call: vi.fn(() => Promise.resolve()) },
          signIn: { call: vi.fn() },
        },
      },
      claudeAccount: {
        cancelSignIn: { call: vi.fn(() => Promise.resolve()) },
        live: { status: status("claude") },
        signIn: { call: vi.fn() },
      },
    },
    toast: vi.fn(),
  };
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(rpc),
}));
vi.mock("@/client/lib/connect-toast", () => ({ showConnectToast: toast }));

import { useSignInAgain } from "./use-sign-in-again";
import {
  useChatGPTConnect,
  useClaudeConnect,
  useGrokConnect,
} from "./use-connect";

afterEach(() => {
  vi.clearAllMocks();
  getDefaultStore().set(defaultModelModalAtom, null);
});

/** A surface's hook, with the query cache the Claude and Grok ones read. */
function renderSurface<Result>(hook: () => Result) {
  const queryClient = new QueryClient();
  return renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

const PROVIDERS = [
  {
    useSurface: () => useChatGPTConnect({ takesSignedIn: true }),
    provider: "chatgpt",
    signIn: rpc.workspace.chatgptAccount.signIn.call,
    signedIn: { account: { id: "acct" }, outcome: "signed-in" },
    cancelSignIn: rpc.workspace.chatgptAccount.cancelSignIn.call,
  },
  {
    useSurface: () => useClaudeConnect({ takesSignedIn: true }),
    provider: "claude",
    signIn: rpc.claudeAccount.signIn.call,
    signedIn: { account: { id: "acct", kind: "signed-in" } },
    cancelSignIn: rpc.claudeAccount.cancelSignIn.call,
  },
  {
    useSurface: () => useGrokConnect({ takesSignedIn: true }),
    provider: "grok",
    signIn: rpc.workspace.grokAccount.signIn.call,
    signedIn: {
      account: { id: "acct", state: "signed-in" },
      outcome: "signed-in",
    },
    cancelSignIn: rpc.workspace.grokAccount.cancelSignIn.call,
  },
] as const;

/** A surface's hook and the window's answers, with the sign-in pressed. */
function press(
  entry: (typeof PROVIDERS)[number],
  input?: { asksDefaultModel: boolean },
) {
  const signIn = held();
  const check = held();
  entry.signIn.mockReturnValue(signIn.promise);
  rpc.accountCheck.connect.call.mockReturnValue(check.promise);
  renderWithDefaultStore(<ConnectAnswers />);
  const surface = renderSurface(entry.useSurface);
  let started!: Promise<unknown>;
  act(() => {
    started = surface.result.current.start(input);
  });
  return { check, signIn, started, surface };
}

/** The signal the plan check was handed. */
const checkSignal = () =>
  (
    rpc.accountCheck.connect.call.mock.calls[0] as unknown as [
      unknown,
      { signal: AbortSignal },
    ]
  )[1].signal;

describe.each(PROVIDERS)("$provider's connect", (entry) => {
  it("asks for the account named or another one, and answers whose the sign-in was", async () => {
    const wrongAccount = {
      asked: "sam@finchmail.example",
      kind: "different-account",
      signedIn: "sam@harborline.example",
    };
    entry.signIn.mockResolvedValue({ outcome: "wrong-account", wrongAccount });
    const surface = renderSurface(entry.useSurface);
    await act(() =>
      surface.result.current.start({ accountId: "acct", another: true }),
    );
    expect(entry.signIn.mock.calls[0]?.[0]).toMatchObject({
      accountId: "acct",
      another: true,
    });
    expect(surface.result.current.outcome).toEqual(wrongAccount);
    expect(rpc.accountCheck.connect.call).not.toHaveBeenCalled();
  });

  it("still checks the plan and says it once the surface left mid-sign-in", async () => {
    const { check, signIn, surface } = press(entry);
    surface.unmount();
    await act(async () => {
      signIn.resolve(entry.signedIn);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(rpc.accountCheck.connect.call).toHaveBeenCalledOnce();
    });
    expect(checkSignal().aborted).toBe(false);
    await act(async () => {
      check.resolve({ modelName: "Model", outcome: { kind: "ready" } });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
    expect(toast.mock.calls[0]?.slice(0, 2)).toEqual([
      {
        accountId: "acct",
        isNewAccount: true,
        modelName: "Model",
        outcome: { kind: "ready" },
      },
      entry.provider,
    ]);
  });

  it.each([true, false])(
    "asks for the default model in the place of a surface that would have: %s",
    async (asksDefaultModel) => {
      const { check, signIn, surface } = press(entry, { asksDefaultModel });
      surface.unmount();
      await act(async () => {
        signIn.resolve(entry.signedIn);
        await Promise.resolve();
      });
      await act(async () => {
        check.resolve({ outcome: { kind: "ready" } });
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(toast).toHaveBeenCalledOnce();
      });
      expect(
        getDefaultStore().get(defaultModelModalAtom)?.connection.kind,
      ).toBe(asksDefaultModel ? "sign-in" : undefined);
    },
  );

  it("keeps checking the plan when the surface leaves during the check", async () => {
    const { check, signIn, surface } = press(entry);
    await act(async () => {
      signIn.resolve(entry.signedIn);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(surface.result.current.phase).toBe("checking");
    });
    surface.unmount();
    expect(checkSignal().aborted).toBe(false);
    await act(async () => {
      check.resolve({ outcome: { kind: "out-of-usage" } });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
  });

  it("leaves the answer to a surface still up, with no toast of the window's", async () => {
    const { check, signIn, started, surface } = press(entry);
    await act(async () => {
      signIn.resolve(entry.signedIn);
      await Promise.resolve();
    });
    await act(async () => {
      check.resolve({ outcome: { kind: "ready" } });
      await started;
    });
    expect(surface.result.current.outcome).toEqual({ kind: "ready" });
    expect(toast).not.toHaveBeenCalled();
  });

  it("ends the sign-in in main on Cancel, and says nothing", async () => {
    const { signIn, started, surface } = press(entry);
    act(() => {
      surface.result.current.cancel();
    });
    expect(entry.cancelSignIn).toHaveBeenCalledOnce();
    await act(async () => {
      signIn.resolve({ outcome: "canceled" });
      await started;
    });
    expect(surface.result.current.waiting).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("ends the plan check in main on Cancel while it checks", async () => {
    const { signIn, surface } = press(entry);
    await act(async () => {
      signIn.resolve(entry.signedIn);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(surface.result.current.phase).toBe("checking");
    });
    act(() => {
      surface.result.current.cancel();
    });
    expect(rpc.accountCheck.cancel.call).toHaveBeenCalledWith({
      provider: entry.provider,
    });
    expect(checkSignal().aborted).toBe(true);
    expect(entry.cancelSignIn).not.toHaveBeenCalled();
  });
});

describe("a declined sign-in", () => {
  it("says so on a surface still up, and in a toast once it left", async () => {
    const grok = PROVIDERS[2];
    const up = press(grok);
    await act(async () => {
      up.signIn.resolve({ outcome: "declined" });
      await up.started;
    });
    expect(up.surface.result.current.outcome).toEqual({ kind: "declined" });
    expect(toast).not.toHaveBeenCalled();

    const left = press(grok);
    left.surface.unmount();
    await act(async () => {
      left.signIn.resolve({ outcome: "declined" });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
    expect(toast.mock.calls[0]?.[0]).toEqual({
      isNewAccount: true,
      outcome: { kind: "declined" },
    });
  });

  it("asks ChatGPT's account again from any way in once plan access was left unchecked", async () => {
    const chatgpt = PROVIDERS[0];
    const first = press(chatgpt);
    await act(async () => {
      first.signIn.resolve({ account: { id: "acct-1" }, outcome: "plan-off" });
      await first.started;
    });
    expect(first.surface.result.current.outcome).toEqual({ kind: "declined" });

    press(chatgpt);
    expect(
      rpc.workspace.chatgptAccount.signIn.call.mock.calls[1]?.[0],
    ).toMatchObject({
      accountId: "acct-1",
    });
  });
});

describe("Sign in again from a chat", () => {
  it("toasts once while it is still up", async () => {
    const signIn = held();
    rpc.workspace.chatgptAccount.signIn.call.mockReturnValue(signIn.promise);
    rpc.accountCheck.connect.call.mockResolvedValue({
      outcome: { kind: "ready" },
    });
    renderWithDefaultStore(<ConnectAnswers />);
    const again = renderSurface(() => useSignInAgain());
    act(() => {
      again.result.current.signIn("chatgpt-account", "acct");
    });
    await act(async () => {
      signIn.resolve({ account: { id: "acct" }, outcome: "signed-in" });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
    // Nothing more lands after the answer was the surface's.
    await act(() => Promise.resolve());
    expect(toast).toHaveBeenCalledOnce();
  });
});
