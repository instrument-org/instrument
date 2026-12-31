import { type ConnectOutcome } from "@instrument-org/shared";
import { type SignInPurpose } from "@/shared/website-wait";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Where a connect stands: idle, waiting on the browser, checking the plan,
 * or signed in with the website taking the person through its plans.
 */
export type ConnectPhase = "checking" | "idle" | "on-web" | "signing-in";

/** How a connect ended, with the model it made the default when it made one. */
export interface ConnectResult {
  /** The plan's account signed in to, once it was checked. */
  accountId?: string;
  /** The dialog that waited on the browser said it, so nothing says it again. */
  isSaid?: boolean;
  modelName?: string;
  outcome: ConnectOutcome;
  /** What an Instrument sign-in was for. */
  purpose?: SignInPurpose;
}

/** What one attempt is handed: its own signal, and a way to say its phase. */
interface Attempt {
  /** Moves the attempt on, while it is still the current one. */
  onPhase: (phase: ConnectPhase) => void;
  /** Ends when the attempt is canceled or replaced; never when a surface leaves. */
  signal: AbortSignal;
}

/** The surface that pressed, as long as it is on screen to hear the answer. */
export interface ConnectStarter {
  isMounted: () => boolean;
  /**
   * Finishes a ready answer itself while it is on screen (the sheet's model
   * page, setup's next step, a toast of its own); without it, a ready
   * answer goes to the window even while the surface is up.
   */
  takesSignedIn: boolean;
}

/** A starter that is never on screen: its answer always goes to the window. */
export const WINDOW_STARTER: ConnectStarter = {
  isMounted: () => false,
  takesSignedIn: false,
};

/**
 * One provider's connect, kept by the window rather than by the surface that
 * pressed: a surface leaving mid-sign-in never ends it, so the sign-in, the
 * plan check and the default model all run to the end, and the answer goes
 * to the window (`onUntaken`) when no surface is there to take it.
 */
export interface ConnectRun<Input> {
  cancel: () => void;
  /** Where the attempt under way stands, the same for every way in. */
  phase: () => ConnectPhase;
  /** Calls `onChange` when the phase moves; answers the way to stop. */
  subscribe: (onChange: () => void) => () => void;
  /**
   * Starts an attempt, replacing any under way. Resolves with how it ended
   * while `starter` is on screen, `canceled` once `cancel` ends it, and
   * undefined when a newer attempt replaced it or the starter left.
   */
  start: (
    input: Input,
    starter: ConnectStarter,
  ) => Promise<ConnectResult | undefined>;
}

export function connectRun<Input>({
  onCancel,
  onUntaken,
  run,
}: {
  /** Ends the provider's own side of an attempt in `phase`. */
  onCancel: (phase: ConnectPhase) => void;
  /** An answer no surface on screen takes, for the window to say. */
  onUntaken: (result: ConnectResult, input: Input) => void;
  run: (input: Input, attempt: Attempt) => Promise<ConnectResult>;
}): ConnectRun<Input> {
  let current: AbortController | undefined;
  let phase: ConnectPhase = "idle";
  const listeners = new Set<() => void>();
  const moveTo = (next: ConnectPhase) => {
    phase = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const start = async (
    input: Input,
    starter: ConnectStarter,
  ): Promise<ConnectResult | undefined> => {
    current?.abort();
    const controller = new AbortController();
    current = controller;
    const isCurrent = () => current === controller;
    moveTo("signing-in");
    const settled = await run(input, {
      onPhase: (next) => {
        if (isCurrent()) {
          moveTo(next);
        }
      },
      signal: controller.signal,
    }).catch(
      (error: unknown): ConnectResult => ({
        outcome: {
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        },
      }),
    );
    if (!isCurrent()) {
      return controller.signal.reason === CANCELED && starter.isMounted()
        ? { outcome: { kind: "canceled" } }
        : undefined;
    }
    current = undefined;
    moveTo("idle");
    const isOnScreen = starter.isMounted();
    const taken =
      isOnScreen && (starter.takesSignedIn || settled.outcome.kind !== "ready");
    if (!taken && settled.outcome.kind !== "canceled") {
      onUntaken(settled, input);
    }
    return isOnScreen ? settled : undefined;
  };

  const cancel = () => {
    const controller = current;
    if (!controller) {
      return;
    }
    current = undefined;
    onCancel(phase);
    controller.abort(CANCELED);
    moveTo("idle");
  };

  return {
    cancel,
    phase: () => phase,
    start,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

export interface ConnectFlow<Input> {
  cancel: () => void;
  /** The last attempt's answer, until the next one starts or `reset`. */
  outcome: ConnectOutcome | undefined;
  modelName: string | undefined;
  phase: ConnectPhase;
  /** Forgets the last answer, for a surface going back to its start. */
  reset: () => void;
  /**
   * Starts an attempt, replacing any under way. Resolves with how it ended,
   * `canceled` once `cancel` ends it, and undefined when a newer attempt or
   * the surface leaving dropped it, so a caller acts only on an answer that
   * is still its own.
   */
  start: (input: Input) => Promise<ConnectResult | undefined>;
  waiting: boolean;
}

/**
 * A surface's view of one provider's window-held connect (`connectRun`):
 * the phase is the window's, shared by every way in, and the answer is this
 * hook's own, for the attempts it started, so nothing leaks from one way in
 * to another. Leaving the screen ends nothing; it only hands the answer to
 * the window. With `takesSignedIn`, see `ConnectStarter`.
 */
export function useConnectFlow<Input>(
  connect: ConnectRun<Input>,
  { takesSignedIn = false }: { takesSignedIn?: boolean } = {},
): ConnectFlow<Input> {
  const phase = useSyncExternalStore(connect.subscribe, connect.phase);
  const [result, setResult] = useState<ConnectResult>();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = async (input: Input) => {
    setResult(undefined);
    const settled = await connect.start(input, {
      isMounted: () => mounted.current,
      takesSignedIn,
    });
    if (settled) {
      setResult(settled);
    }
    return settled;
  };

  return {
    cancel: () => {
      connect.cancel();
      setResult(undefined);
    },
    modelName: result?.modelName,
    outcome: result?.outcome,
    phase,
    reset: () => {
      setResult(undefined);
    },
    start,
    waiting: phase !== "idle",
  };
}

/** The reason an attempt's signal carries when the person canceled it. */
const CANCELED = new Error("Canceled");
