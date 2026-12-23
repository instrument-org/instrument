import { type ModelsService } from "@instrument-org/workspace/workspace-host-protocol";

import { noteHostConnections } from "@/electron-main/lib/get-ai-provider-configs";
import { getSignedInUser } from "@/electron-main/lib/get-signed-in-user";
import { readAccountState } from "@/electron-main/lib/hosted-features";
import {
  forgetImageModelOf,
  imageModelURIForUse,
} from "@/electron-main/lib/image-model";
import { noteSignedOut } from "@/electron-main/lib/notices";
import {
  forgetVideoModelOf,
  videoModelURIForUse,
} from "@/electron-main/lib/video-model";
import { mainConnectionsNow } from "@/electron-main/lib/main-state/models";
import { platformSearchRequest } from "@/electron-main/platform-api/web-search";
import { storedDefaultModel } from "@/electron-main/stores/workspace/preferences";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";

import { keyFiles } from "./key-files";
import { claudeAccount, planSignIns } from "./plan-sign-ins";

/**
 * The stored default model and the account's state, the image and video
 * default models, the routes this computer settled on, kept for the host
 * in the workspace's state, the account, the key files the host keeps the
 * saved keys and the ChatGPT and Grok accounts in, sealed here, what their
 * sign-ins need of main, Claude Code's sign-ins, and what a web search
 * through the platform is sent with, and the connections main signs in
 * to, read now.
 */
export function modelsService(): ModelsService {
  return {
    accountState: { read: readAccountState },
    claudeAccount,
    forgetMediaModelsOf: (removed) => {
      forgetImageModelOf(removed);
      forgetVideoModelOf(removed);
    },
    keyFiles,
    mainConnections: () => Promise.resolve(mainConnectionsNow()),
    noteConnections: noteHostConnections,
    noteSignedOut,
    planSignIns,
    imageModelURI: imageModelURIForUse,
    videoModelURI: videoModelURIForUse,
    getUser: getSignedInUser,
    platformSearchRequest,
    storedDefaultModel,
    storedModelRoutes: {
      read: () => Promise.resolve(workspaceModelRoutes.read()),
      remember: workspaceModelRoutes.remember,
    },
  };
}
