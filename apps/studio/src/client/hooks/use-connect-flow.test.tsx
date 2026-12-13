import { type ConnectOutcome } from "@/shared/connect-outcome";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  type ConnectPhase,
  type ConnectResult,
  connectRun,
  useConnectFlow,
} from "./use-connect-flow";

/** A connect whose answers the test hands out by hand, one per attempt. */
function setup({ takesSignedIn = true }: { takesSignedIn?: boolean } = {}) {
  const pending: {
    onPhase: (phase: ConnectPhase) => void;
    resolve: (result: ConnectResult) => void;
    signal: AbortSignal;
  }[] = [];
  const onCancel = vi.fn();
  const onUntaken = vi.fn();
  const connect = connectRun<undefined>({
    onCancel,
    onUntaken,
    run: (_input, attempt) =>
      new Promise<ConnectResult>((resolve) => {
        pending.push({ ...attempt, resolve });
      }),
  });
  const answer = (index: number, outcome: ConnectOutcome) => {
    pending[index]?.resolve({ outcome });
  };
  const hook = renderHook(() => useConnectFlow(connect, { takesSignedIn }));
  return { answer, connect, hook, onCancel, onUntaken, pending };
}

describe("useConnectFlow", () => {
  it("waits, moves to checking, and lands the answer", async () => {
    const { answer, hook, onUntaken, pending } = setup();
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = hook.result.current.start(undefined);
    });
    expect(hook.result.current).toMatchObject({
      phase: "signing-in",
      waiting: true,
    });
    act(() => {
      pending[0]?.onPhase("checking");
    });
    expect(hook.result.current.phase).toBe("checking");
    await act(async () => {
      answer(0, { kind: "no-plan" });
      await started;
    });
    expect(hook.result.current).toMatchObject({
      outcome: { kind: "no-plan" },
      phase: "idle",
      waiting: false,
    });
    expect(onUntaken).not.toHaveBeenCalled();
  });

  it("drops an answer that lands after a newer attempt started", async () => {
    const { answer, hook, onUntaken, pending } = setup();
    let first!: Promise<ConnectResult | undefined>;
    let second!: Promise<ConnectResult | undefined>;
    act(() => {
      first = hook.result.current.start(undefined);
    });
    act(() => {
      second = hook.result.current.start(undefined);
    });
    expect(pending[0]?.signal.aborted).toBe(true);
    await act(async () => {
      answer(0, { kind: "ready" });
      await expect(first).resolves.toBeUndefined();
    });
    // The newer attempt still waits, untouched by the older answer.
    expect(hook.result.current).toMatchObject({
      outcome: undefined,
      waiting: true,
    });
    await act(async () => {
      answer(1, { kind: "out-of-usage" });
      await second;
    });
    expect(hook.result.current.outcome).toEqual({ kind: "out-of-usage" });
    expect(onUntaken).not.toHaveBeenCalled();
  });

  it("drops an answer that lands after a cancel, and tells the provider", async () => {
    const { answer, hook, onCancel, onUntaken, pending } = setup();
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = hook.result.current.start(undefined);
      pending[0]?.onPhase("checking");
    });
    act(() => {
      hook.result.current.cancel();
    });
    expect(onCancel).toHaveBeenCalledWith("checking");
    expect(pending[0]?.signal.aborted).toBe(true);
    expect(hook.result.current.waiting).toBe(false);
    await act(async () => {
      answer(0, { kind: "ready" });
      await expect(started).resolves.toEqual({
        outcome: { kind: "canceled" },
      });
    });
    expect(onUntaken).not.toHaveBeenCalled();
  });

  it("keeps going after its surface unmounts, and hands the answer to the window", async () => {
    const { answer, hook, onUntaken, pending } = setup();
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = hook.result.current.start(undefined);
    });
    hook.unmount();
    expect(pending[0]?.signal.aborted).toBe(false);
    answer(0, { kind: "ready" });
    await expect(started).resolves.toBeUndefined();
    expect(onUntaken).toHaveBeenCalledWith(
      { outcome: { kind: "ready" } },
      undefined,
    );
  });

  it("hands a ready answer to the window from a surface that doesn't take it", async () => {
    const { answer, hook, onUntaken } = setup({ takesSignedIn: false });
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = hook.result.current.start(undefined);
    });
    await act(async () => {
      answer(0, { kind: "ready" });
      await started;
    });
    expect(onUntaken).toHaveBeenCalledTimes(1);
  });

  it("keeps any other answer on a surface that doesn't take a ready one", async () => {
    const { answer, hook, onUntaken } = setup({ takesSignedIn: false });
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = hook.result.current.start(undefined);
    });
    await act(async () => {
      answer(0, { kind: "declined" });
      await started;
    });
    expect(hook.result.current.outcome).toEqual({ kind: "declined" });
    expect(onUntaken).not.toHaveBeenCalled();
  });

  it("stops waiting when a retry on the same page lands the same answer", async () => {
    const { answer, hook } = setup();
    for (const index of [0, 1]) {
      let started!: Promise<ConnectResult | undefined>;
      act(() => {
        started = hook.result.current.start(undefined);
      });
      expect(hook.result.current.waiting).toBe(true);
      // A retry clears the answer it is retrying.
      expect(hook.result.current.outcome).toBeUndefined();
      await act(async () => {
        answer(index, { kind: "no-plan" });
        await started;
      });
      expect(hook.result.current).toMatchObject({
        outcome: { kind: "no-plan" },
        waiting: false,
      });
    }
  });

  it("shares the phase between ways in, and keeps each one's answer to itself", async () => {
    const first = setup();
    const second = renderHook(() =>
      useConnectFlow(first.connect, { takesSignedIn: true }),
    );
    let started!: Promise<ConnectResult | undefined>;
    act(() => {
      started = first.hook.result.current.start(undefined);
    });
    expect(second.result.current.waiting).toBe(true);
    await act(async () => {
      first.answer(0, { kind: "out-of-usage" });
      await started;
    });
    expect(first.hook.result.current.outcome).toEqual({
      kind: "out-of-usage",
    });
    expect(second.result.current.outcome).toBeUndefined();
    act(() => {
      first.hook.result.current.reset();
    });
    expect(first.hook.result.current.outcome).toBeUndefined();
  });

  it("reads a run that throws as failed", async () => {
    const connect = connectRun<undefined>({
      onCancel: vi.fn(),
      onUntaken: vi.fn(),
      run: () => Promise.reject(new Error("no callback server")),
    });
    const hook = renderHook(() => useConnectFlow(connect));
    await act(async () => {
      await hook.result.current.start(undefined);
    });
    expect(hook.result.current.outcome).toEqual({
      kind: "failed",
      message: "no callback server",
    });
  });
});
