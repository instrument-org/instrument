import { startSignIn } from "../../lib/apps/mcp/oauth-flow";
import { createMemoryOAuthStore } from "../../lib/apps/memory-config";
import { credentialOrigin } from "../../lib/apps/origin-bound";
import {
  type SignInPage,
  type SignInPages,
  signInOfState,
} from "../../lib/apps/sign-in-pages";
import { loadApp } from "../../lib/apps/store";
import { type WorkspaceAppsConfig } from "../../types";

/** Where a sign-in through `memorySignInPages` comes back to. */
const CALLBACK_ADDRESS = "http://127.0.0.1:1/auth/callback/app";

/** Main's part of a sign-in, in memory, with the browser played by the test. */
export function memorySignInPages(callbackAddress = CALLBACK_ADDRESS): {
  /** The browser comes back with `params`: settles with the page it lands on, `expired` where nobody listens, or stops listening first. */
  comeBack: (
    params: Record<string, string> & { state: string },
  ) => Promise<SignInPage>;
  /** The addresses the window's own browser was about to open. */
  expected: string[];
  pages: SignInPages;
} {
  const waiting = new Map<
    string,
    { land: (page: SignInPage) => void; returned: (params: object) => void }
  >();
  const expected: string[] = [];
  return {
    comeBack: async ({ state, ...params }) => {
      const signIn = waiting.get(signInOfState(state));
      if (!signIn) {
        return { kind: "expired" };
      }
      return new Promise((resolve) => {
        signIn.land = resolve;
        signIn.returned(params);
      });
    },
    expected,
    pages: {
      end: (id, page) => {
        waiting.get(id)?.land(page);
        return Promise.resolve();
      },
      expectPage: ({ address }) => {
        expected.push(address);
        return Promise.resolve();
      },
      listen: ({ id }, signal) => {
        const signIn = {
          land: (_page: SignInPage) => {},
          returned: (_params: object) => {},
        };
        const back = new Promise<object>((resolve) => {
          signIn.returned = resolve;
        });
        waiting.set(id, signIn);
        const over = new Promise<undefined>((settle) => {
          signal.addEventListener("abort", () => {
            waiting.delete(id);
            signIn.land({ kind: "expired" });
            settle(undefined);
          });
        });
        return Promise.resolve(
          (async function* () {
            yield { callbackAddress };
            const returned = await Promise.race([back, over]);
            if (returned) {
              yield { returned: returned as Record<string, string> };
            }
          })(),
        );
      },
    },
  };
}

/** The apps' sign-ins with OAuth over `pages`, with a relay nothing answers at. */
export function memoryOAuth(
  pages: SignInPages = memorySignInPages().pages,
  store = createMemoryOAuthStore(),
): NonNullable<WorkspaceAppsConfig["oauth"]> {
  return {
    pages,
    relayRedirectUrl: (service) =>
      `https://api.example/oauth/${service}/callback`,
    relayTokenUrl: (service) => `https://api.example/oauth/${service}/token`,
    store,
  };
}

/** The address a card for this app shows its sign-in going to. */
export async function shownOrigin(slug: string): Promise<string> {
  return credentialOrigin((await loadApp(slug))._unsafeUnwrap().manifest);
}

/** Starts a sign-in to an app and answers its page's address and the state it carries, failing where none started. */
export async function startedSignIn(
  signIn: Pick<Parameters<typeof startSignIn>[0], "apps" | "lapseMs" | "slug">,
): Promise<{ authorizationUrl: string; state: string }> {
  const started = (
    await startSignIn({
      ...signIn,
      opensIn: "app",
      origin: await shownOrigin(signIn.slug),
    })
  )._unsafeUnwrap();
  if (started.kind !== "started") {
    throw new Error("Expected a sign-in to start");
  }
  const { authorizationUrl } = started;
  const state = new URL(authorizationUrl).searchParams.get("state");
  if (state === null) {
    throw new Error("Expected the page's address to carry a state");
  }
  return { authorizationUrl, state };
}
