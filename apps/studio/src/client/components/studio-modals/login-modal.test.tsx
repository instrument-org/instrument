import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { openLogin } from "@/client/atoms/login-modal";
import { renderWithDefaultStore } from "@/tests/render";

import { LoginModal } from "./login-modal";

const onDefault = vi.hoisted(() => vi.fn());
// A Google sign-in that went through, Done, a field and a filled button.
vi.mock("@/client/components/studio-modals/add-provider-sheet", () => ({
  AddProviderSheet: ({
    onComplete,
    onDone,
    onInstrumentSignedIn,
  }: {
    onComplete: (picked?: string) => void;
    onDone: () => void;
    onInstrumentSignedIn: (result: unknown) => void;
  }) => (
    <>
      <input aria-label="API key" />
      <button data-default="" onClick={onDefault} type="button">
        Choose
      </button>
      <button
        onClick={() => {
          onInstrumentSignedIn({});
        }}
        type="button"
      >
        Sign in
      </button>
      <button
        onClick={() => {
          onComplete("picked");
        }}
        type="button"
      >
        Pick a model
      </button>
      <button onClick={onDone} type="button">
        Done
      </button>
    </>
  ),
}));

vi.mock("@/client/components/studio-modals/instrument-log-in", () => ({
  AfterInstrumentSignIn: ({ next }: { next: { kind: string } }) => (
    <p>after: {next.kind}</p>
  ),
  InstrumentLogInPage: () => null,
  useHasOwnAI: () => false,
}));

const held = vi.hoisted(() => ({
  signals: [] as (AbortSignal | undefined)[],
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    gateway: {
      videoModels: {
        live: {
          choosing: {
            call: (_: undefined, { signal }: { signal?: AbortSignal }) => {
              held.signals.push(signal);
              return new Promise(() => {});
            },
          },
        },
      },
    },
  }),
}));

describe("LoginModal", () => {
  it("finishes an opening closed after its own sign-in", () => {
    renderWithDefaultStore(<LoginModal />);
    const onCompleted = vi.fn();

    act(() => {
      openLogin(undefined, onCompleted);
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it("hands the model picked in the sheet to what opened it", () => {
    renderWithDefaultStore(<LoginModal />);
    const onCompleted = vi.fn();

    act(() => {
      openLogin(undefined, onCompleted);
    });
    fireEvent.click(screen.getByRole("button", { name: "Pick a model" }));

    expect(onCompleted.mock.calls).toEqual([["picked"]]);
  });

  it("does not finish the next opening with a sign-in from one left by Done", () => {
    renderWithDefaultStore(<LoginModal />);
    const first = vi.fn();
    const second = vi.fn();

    act(() => {
      openLogin(undefined, first);
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    act(() => {
      openLogin(undefined, second);
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it("opens on the page a sign-in made outside the dialog goes on to", () => {
    renderWithDefaultStore(<LoginModal />);

    act(() => {
      openLogin({
        after: {
          next: { kind: "plans", status: undefined },
          result: { outcome: { kind: "ready" } },
        },
        instrumentOnly: true,
      });
    });

    expect(screen.getByText("after: plans")).toBeDefined();
  });

  it("holds the chats waiting on a video model until the video sheet closes", () => {
    renderWithDefaultStore(<LoginModal />);
    act(() => {
      openLogin({ makes: "image" });
    });
    expect(held.signals).toEqual([]);

    act(() => {
      openLogin({ makes: "video" });
    });
    expect(held.signals.map((signal) => signal?.aborted)).toEqual([false]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(held.signals.map((signal) => signal?.aborted)).toEqual([true]);
  });

  it("presses the filled button on Return, from anywhere but a field", () => {
    renderWithDefaultStore(<LoginModal />);
    act(() => {
      openLogin({ makes: "video" });
    });
    const dialog = screen.getByRole("dialog", { name: "Add a video provider" });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onDefault).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Enter" });
    expect(onDefault).toHaveBeenCalledTimes(1);
  });
});
