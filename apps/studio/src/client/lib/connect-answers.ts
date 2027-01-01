import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { type BillingNotice } from "@/client/lib/billing";
import { type RPCOutput } from "@/client/rpc/client";
import {
  type ClaimedInvite,
  type ConnectProvider,
} from "@instrument-org/shared";
import { useSyncExternalStore } from "react";

/**
 * Connect answers no surface on screen took, for the window to say
 * (`ConnectAnswers`, mounted beside the app-wide modals): a plan's answer as
 * a toast, and an Instrument sign-in that went through as its account
 * check, which shows the signed-in toast or opens the log-in dialog on the
 * page the account needs next.
 */

type Status = RPCOutput["billing"]["status"];

/** Where a sign-in goes once someone has signed in to Instrument with Google. */
export type InstrumentSignInNext =
  | { kind: "finish" }
  /** The sign-in claimed an invite, which the welcome says. */
  | { invite: ClaimedInvite; kind: "invite" }
  /** An account a plan can't help: a failed payment or revoked access. */
  | { kind: "notice"; notice: BillingNotice }
  | { kind: "plans" }
  /** Signed in for the account itself, with no AI to chat with yet. */
  | { kind: "signed-in" };

/** A page a sign-in goes on to when it isn't done, with the account read for it. */
export type AfterSignInPage = Exclude<
  InstrumentSignInNext,
  { kind: "finish" }
> & { status: Status | undefined };

/**
 * A surface showing where an Instrument sign-in goes in place while it is
 * up: the log-in dialog, whose next page replaces the one signed in from.
 */
export interface SignInTaker {
  isActive: () => boolean;
  /** With `asksDefaultModel`, the default model is still to be asked for. */
  onFinish: (asksDefaultModel: boolean) => void;
  onNext: (next: AfterSignInPage) => void;
}

/** One answer the window says, and how to go through its connect again. */
export interface ConnectAnswer {
  /** A plan's, ready: the window asks for the default model after saying it. */
  asksDefaultModel?: boolean;
  id: number;
  /** A plan's, from a sign-in to add an account rather than to one already here. */
  isNewAccount?: boolean;
  provider: ConnectProvider;
  result: ConnectResult;
  /** Starts the same connect again, for a toast's Try again. */
  retry?: () => void;
  taker?: SignInTaker;
}

let waiting: ConnectAnswer[] = [];
let handed = 0;
const listeners = new Set<() => void>();

function setWaiting(next: ConnectAnswer[]) {
  waiting = next;
  for (const listener of listeners) {
    listener();
  }
}

/** The answers waiting for the window, oldest first. */
export function connectAnswers(): readonly ConnectAnswer[] {
  return waiting;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The same, for a component, which renders again as they change. */
export function useConnectAnswers(): readonly ConnectAnswer[] {
  return useSyncExternalStore(subscribe, connectAnswers);
}

/** Hands an answer to the window. */
export function handToWindow(answer: Omit<ConnectAnswer, "id">) {
  handed += 1;
  setWaiting([...waiting, { ...answer, id: handed }]);
}

/** Takes an answer the window has said out of the waiting ones. */
export function settleAnswer(id: number) {
  setWaiting(waiting.filter((answer) => answer.id !== id));
}

/**
 * Hands a ready Instrument sign-in to the window's account check; `taker`
 * hears where it goes while it is still active, and otherwise the window
 * says it.
 */
export function checkInstrumentSignIn(
  result: ConnectResult,
  taker?: SignInTaker,
) {
  handToWindow({ provider: "instrument", result, taker });
}
