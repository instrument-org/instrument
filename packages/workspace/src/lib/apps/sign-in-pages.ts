import { type SignInOpensIn } from "./connection-record";

/** The app a sign-in's page names, with its icon: its own, else the directory's for the service it reaches. */
export interface SignInService {
  /** The service's slug in the directory, where its icon is. */
  directory?: string;
  icon?: { bytes: Uint8Array; fileName: string };
  name: string;
}

/** How a sign-in the browser came back from ended, for the page main shows there. */
export type SignInPage =
  | {
      kind: "connected";
      /** Where the sign-in ran: one in the person's own browser brings the app forward. */
      opensIn: SignInOpensIn;
      service: SignInService;
    }
  /** The service would not let Instrument connect, by its own rule. */
  | { kind: "declined" | "refused"; service: SignInService }
  /** Nobody waits for it: an old tab, a second visit, or a sign-in ended meanwhile. */
  | { kind: "expired" }
  | { error: string; kind: "failed"; service: SignInService };

/**
 * What a sign-in to an app needs of main: its callback server, and the
 * window's own browser. ChatGPT's and Grok's sign-ins have `planSignIns`.
 */
export interface SignInPages {
  /** The browser that came back from a sign-in lands on `page`, and the app comes forward where the person is elsewhere. */
  end(id: string, page: SignInPage): Promise<void>;
  /** The window is about to open a sign-in's page in its own browser, whose pages stay out of the history until it is over. */
  expectPage(signIn: { address: string; id: string }): Promise<void>;
  /**
   * Listens for the browser coming back from one sign-in until the signal
   * aborts: first where it should come back to, then what it came back with.
   * From then on it waits for `end`; one whose listening stopped is told the
   * sign-in is over.
   */
  listen(
    signIn: { id: string },
    signal: AbortSignal,
  ): Promise<
    AsyncIterable<
      { callbackAddress: string } | { returned: Record<string, string> }
    >
  >;
}

/**
 * The `state` a sign-in's address carries, which names it to main as the
 * browser comes back. A sign-in through our API's relay has the loopback
 * port in front, which the relay passes the browser on to.
 */
export function signInState(id: string, relayedToPort?: string): string {
  return relayedToPort === undefined ? id : `${relayedToPort}.${id}`;
}

/** The sign-in a `state` names (`signInState`). */
export function signInOfState(state: string): string {
  return state.slice(state.lastIndexOf(".") + 1);
}
