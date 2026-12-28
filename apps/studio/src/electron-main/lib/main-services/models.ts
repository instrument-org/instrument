import { type ModelsService } from "@instrument-org/workspace/workspace-host-protocol";

import { getSignedInUser } from "@/electron-main/lib/get-signed-in-user";
import { readAccountState } from "@/electron-main/lib/hosted-features";
import { platformSearchRequest } from "@/electron-main/platform-api/web-search";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";

import { keyFiles } from "./key-files";
import { claudeAccount, planSignIns } from "./plan-sign-ins";

/**
 * The account's state, the routes this computer settled on, kept for the host
 * in the workspace's state, the account, the key files the host keeps the
 * saved keys and the ChatGPT and Grok accounts in, sealed here, what their
 * sign-ins need of main, Claude Code's sign-ins, and what a web search
 * through the platform is sent with.
 */
export function modelsService(): Required<ModelsService> {
  return {
    accountState: { read: readAccountState },
    claudeAccount,
    keyFiles,
    planSignIns,
    getUser: getSignedInUser,
    platformSearchRequest,
    storedModelRoutes: {
      read: () => Promise.resolve(workspaceModelRoutes.read()),
      remember: workspaceModelRoutes.remember,
    },
  };
}
