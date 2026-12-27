import { settleSignIn } from "@/electron-main/browser-view/history-intents";
import {
  type SignInPage,
  signInOfState,
} from "@instrument-org/workspace/electron";

/** A sign-in to an app the host waits on, by the id its page's address carries. */
interface ListeningSignIn {
  /** The browser is back, with these parameters. */
  cameBack: (returned: Record<string, string>) => void;
  /** Settles with the page the browser lands on; `expired` once nobody listens. */
  page: Promise<SignInPage>;
  /** Shows the browser its page. */
  show: (page: SignInPage) => void;
}

const listening = new Map<string, ListeningSignIn>();

const EXPIRED: SignInPage = { kind: "expired" };

/**
 * Listens for the browser coming back from the sign-in `id` until `signal`
 * aborts, which it does with the host's run: first `callbackAddress`, where
 * it comes back to, then what it came back with. A browser still waiting for
 * its page then is told the sign-in is over. The answer stays open until
 * then: `signal` hears nothing of the host's run once its answer has ended.
 */
export function listenForSignIn(
  { callbackAddress, id }: { callbackAddress: string; id: string },
  signal: AbortSignal,
): AsyncIterable<
  { callbackAddress: string } | { returned: Record<string, string> }
> {
  let show: ListeningSignIn["show"] = () => undefined;
  const page = new Promise<SignInPage>((resolve) => {
    show = resolve;
  });
  let cameBack: ListeningSignIn["cameBack"] = () => undefined;
  let stopped = () => {};
  const untilStopped = new Promise<void>((resolve) => {
    stopped = resolve;
  });
  const returned = new Promise<Record<string, string> | undefined>(
    (resolve) => {
      cameBack = resolve;
      const stop = () => {
        listening.delete(id);
        settleSignIn(id);
        show(EXPIRED);
        resolve(undefined);
        stopped();
      };
      if (signal.aborted) {
        stop();
        return;
      }
      listening.set(id, { cameBack, page, show });
      signal.addEventListener("abort", stop, { once: true });
    },
  );
  return (async function* () {
    yield { callbackAddress };
    const back = await returned;
    if (back) {
      yield { returned: back };
      await untilStopped;
    }
  })();
}

/** Shows the browser that came back from the sign-in `id` its page. */
export function endSignIn(id: string, page: SignInPage): void {
  listening.get(id)?.show(page);
}

/**
 * The browser came back from a sign-in: tells the host, once, and settles
 * with the page it lands on, the same one for each visit made before the
 * host answers. An address nobody listens for is expired.
 */
export function receiveSignIn(params: URLSearchParams): Promise<SignInPage> {
  const { state, ...returned } = Object.fromEntries(params);
  const id = state === undefined ? undefined : signInOfState(state);
  const signIn = id === undefined ? undefined : listening.get(id);
  if (id === undefined || signIn === undefined) {
    return Promise.resolve(EXPIRED);
  }
  // The sign-in's pages in the window's browser end with this one: where
  // the tab goes next is the person's own history again.
  settleSignIn(id);
  signIn.cameBack(returned);
  return signIn.page;
}
