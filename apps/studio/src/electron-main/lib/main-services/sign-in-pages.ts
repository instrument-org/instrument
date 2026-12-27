import { AUTH_CALLBACK_PATHS } from "@/electron-main/auth/routes";
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { endSignIn, listenForSignIn } from "@/electron-main/auth/sign-in-pages";
import { expectSignIn } from "@/electron-main/browser-view/history-intents";
import { type MainServices } from "@instrument-org/workspace/workspace-host-protocol";

/** What a sign-in to an app needs of main: its callback server, and the window's own browser. */
export function signInPagesService(): MainServices["signInPages"] {
  return {
    end: (id, page) => {
      endSignIn(id, page);
      return Promise.resolve();
    },
    expectPage: ({ address, id }) => {
      expectSignIn(id, address);
      return Promise.resolve();
    },
    listen: async ({ id }, signal) => {
      const server = await startAuthCallbackServer();
      if (!server) {
        throw new Error("The sign-in callback server isn't running");
      }
      return listenForSignIn(
        {
          // The port the server bound, not the one it asks for: a second
          // running instance has that one, and knows nothing of this sign-in.
          callbackAddress: `http://127.0.0.1:${String(server.port)}${AUTH_CALLBACK_PATHS.app}`,
          id,
        },
        signal,
      );
    },
  };
}
