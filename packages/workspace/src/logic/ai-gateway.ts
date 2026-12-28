import {
  type AIGatewayApp,
  type AIGatewayEnv,
  inProcessFetch,
} from "@instrument-org/ai-gateway";
import {
  AI_GATEWAY_API_PATH,
  APP_CLIENT_NAME_STUDIO,
} from "@instrument-org/shared";
import { Hono } from "hono";

import { tellApp } from "../lib/agent-news";
import { isSpentAllowance } from "../lib/classify-provider-error";
import { joinHostedLine } from "../lib/hosted-line";
import { type ModelAccess } from "../lib/model-access/model-access";
import { report } from "../lib/reporter";
import { workspacePlaces } from "../lib/workspace-places";

type Fetch = typeof globalThis.fetch;

/**
 * A fetch that hands each request to the model gateway in this process, run
 * over the workspace's models: where provider credentials are added, and
 * requests wait out what a connection refused.
 */
export function aiGatewayFetchOf({
  aiGatewayApp,
  models,
}: {
  aiGatewayApp: AIGatewayApp;
  models: Pick<
    ModelAccess,
    | "getAIProviderConfigs"
    | "refreshExpiredCredentials"
    | "replaceRefusedCredential"
  >;
}): Fetch {
  const app = new Hono();
  app.use<string, AIGatewayEnv>(`${AI_GATEWAY_API_PATH}/*`, async (c, next) => {
    if (models.refreshExpiredCredentials) {
      c.set("refreshExpiredCredentials", models.refreshExpiredCredentials);
    }
    if (models.replaceRefusedCredential) {
      c.set("replaceRefusedCredential", models.replaceRefusedCredential);
    }
    c.set("getAIProviderConfigs", models.getAIProviderConfigs);
    // What the gateway captures is the gateway's, wherever it runs.
    c.set("captureException", (error, context) => {
      report(error, {
        area: "ai-gateway",
        ...context,
      });
    });
    c.set("reportPlatformRefusal", (refusal) => {
      tellApp({ refusal, type: "requestRefused" });
    });
    c.set("isSpent", isSpentAllowance);
    c.set("joinHostedLine", joinHostedLine);
    c.set("clientInfo", {
      clientArch: process.arch,
      clientName: APP_CLIENT_NAME_STUDIO,
      clientPlatform: process.platform,
      clientVersion: workspacePlaces().appVersion,
    });
    await next();
  });
  app.route("/", aiGatewayApp);
  return inProcessFetch(app);
}
