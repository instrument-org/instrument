import {
  claudeAccountStatusKnown,
  claudeAccountUsage,
  refreshClaudeAccountStatus,
} from "@/electron-main/lib/claude-account";
import { openPlanSignInPage } from "@/electron-main/lib/plan-sign-in-page";
import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getAnonymousPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import { AUTH_CALLBACK_PATHS } from "@/electron-main/auth/routes";
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import { logger } from "@/electron-main/lib/electron-logger";
import { type ModelsService } from "@instrument-org/workspace/workspace-host-protocol";

const log = logger.scope("plan-sign-ins");

/** How long our API has to serve a sign-in setup before the built-in one stands. */
const SETUP_TIMEOUT_MS = 3000;

/**
 * What the host's ChatGPT and Grok sign-ins need of main: its sign-in
 * callback server, the page opened where the person asked, the app's
 * window brought up, and the setup our API serves, asked without the
 * account token so a sign-in stays unlinked to the account.
 */
export const planSignIns: NonNullable<ModelsService["planSignIns"]> = {
  chatGPTRedirectURI: async () => {
    const server = await startAuthCallbackServer();
    if (!server) {
      throw new Error("The sign-in callback server isn't running");
    }
    return `http://127.0.0.1:${String(server.port)}${AUTH_CALLBACK_PATHS.chatgpt}`;
  },
  focusApp: focusAppWindow,
  openPage: openPlanSignInPage,
  setup: async (provider) => {
    const base = platformApiBaseUrl();
    if (!base) {
      return undefined;
    }
    const response = await fetch(`${base}/${provider}/sign-in-setup`, {
      headers: getAnonymousPlatformApiHeaders(),
      signal: AbortSignal.timeout(SETUP_TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn(
        `The ${provider} sign-in setup answered ${String(response.status)}`,
      );
      return undefined;
    }
    const served: unknown = await response.json();
    return served;
  },
};

/** Claude Code's sign-ins and usage, which main reads by running it, for the host's account check. */
export const claudeAccount: NonNullable<ModelsService["claudeAccount"]> = {
  status: async ({ force }) => {
    const status = await refreshClaudeAccountStatus({ force });
    return {
      accounts: status.accounts.map((account) => ({
        id: account.id,
        kind: account.kind,
        label: account.label,
        ...(account.name && { name: account.name }),
        ...(account.kind === "signed-in" &&
          account.plan !== undefined && { plan: account.plan }),
      })),
      kind: status.kind,
    };
  },
  statusKnown: async () => {
    await claudeAccountStatusKnown();
  },
  usage: claudeAccountUsage,
};
