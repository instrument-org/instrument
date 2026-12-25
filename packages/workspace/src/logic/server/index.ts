import { serve, type ServerType } from "@hono/node-server";
import {
  type AIGatewayApp,
  type AIGatewayEnv,
  type HostedLimiter,
} from "@instrument-org/ai-gateway";
import {
  AI_GATEWAY_API_PATH,
  APP_CLIENT_NAME_STUDIO,
  listenWithPortFallback,
} from "@instrument-org/shared";
import { Hono } from "hono";
import { type ActorRefFrom, type AnyEventObject, fromCallback } from "xstate";

import { joinHostedLine } from "../../lib/hosted-line";
import { type HostedLeases, type WorkspaceConfig } from "../../types";
import { DEFAULT_APPS_SERVER_PORT, LOOPBACK_HOST } from "./constants";
import { setupCdpWebSocketBridge } from "./routes/cdp-sockets";
import { type WorkspaceServerParentRef } from "./types";
import { setWorkspaceServerPort } from "./url";

/**
 * The hosted limiter's acquire as the model proxy takes it, whose answer is
 * the release, over the workspace's leases.
 */
function limiterOverLeases(
  leases: HostedLeases,
): Pick<HostedLimiter, "acquire"> {
  return {
    acquire: async ({ signal, ...request }) => {
      const { lease } = await leases.acquire(request, { signal });
      return (outcome) => {
        leases.release({ lease, ...outcome });
      };
    },
  };
}

/**
 * The loopback server: the CDP bridge agent-browser drives a guest through,
 * and the model proxy every in-process model call is pointed at, which is
 * where provider credentials are added. It serves no files; a page on this
 * computer opens at its `file://` address for the person and the agent alike.
 */
export const workspaceServerLogic = fromCallback<
  AnyEventObject,
  {
    aiGatewayApp: AIGatewayApp;
    parentRef: WorkspaceServerParentRef;
    workspaceConfig: WorkspaceConfig;
  }
>(({ input }) => {
  const app = new Hono();

  app.use<string, AIGatewayEnv>(`${AI_GATEWAY_API_PATH}/*`, async (c, next) => {
    if (input.workspaceConfig.refreshExpiredCredentials) {
      c.set(
        "refreshExpiredCredentials",
        input.workspaceConfig.refreshExpiredCredentials,
      );
    }
    if (input.workspaceConfig.replaceRefusedCredential) {
      c.set(
        "replaceRefusedCredential",
        input.workspaceConfig.replaceRefusedCredential,
      );
    }
    c.set("getAIProviderConfigs", input.workspaceConfig.getAIProviderConfigs);
    // What the gateway captures is the gateway's, wherever it is mounted.
    c.set("captureException", (error, context) => {
      input.workspaceConfig.captureException(error, {
        area: "ai-gateway",
        ...context,
      });
    });
    c.set("reportPlatformRefusal", input.workspaceConfig.reportPlatformRefusal);
    if (input.workspaceConfig.hostedLimiter) {
      c.set(
        "hostedLimiter",
        limiterOverLeases(input.workspaceConfig.hostedLimiter),
      );
      c.set("joinHostedLine", joinHostedLine);
    }
    c.set("clientInfo", {
      clientArch: process.arch,
      clientName: APP_CLIENT_NAME_STUDIO,
      clientPlatform: process.platform,
      clientVersion: input.workspaceConfig.appVersion,
    });
    await next();
  });
  app.route("/", input.aiGatewayApp);

  let server: null | ServerType = null;

  void listenWithPortFallback({
    basePort: DEFAULT_APPS_SERVER_PORT,
    listen: (port) =>
      serve({ fetch: app.fetch, hostname: LOOPBACK_HOST, port }),
  })
    .then(({ port, server: startedServer }) => {
      server = startedServer;
      setWorkspaceServerPort(port);

      // A socket error on a listening server is otherwise an uncaught
      // exception, which ends a process with no listener for one and reaches
      // the host's listener (`reportProcessErrors`) with nothing naming the server.
      startedServer.on("error", (error) => {
        input.workspaceConfig.captureException(
          new Error("Workspace server error", { cause: error }),
        );
      });

      setupCdpWebSocketBridge(
        startedServer,
        input.workspaceConfig,
        input.parentRef,
      );

      input.parentRef.send({
        type: "workspaceServer.started",
        value: { port },
      });
    })
    .catch((error: unknown) => {
      input.parentRef.send({
        type: "workspaceServer.error",
        value: {
          error: new Error("Failed to start the workspace server", {
            cause: error,
          }),
        },
      });
    });

  return () => {
    if (server) {
      server.close();
    }
  };
});

export type WorkspaceServerActorRef = ActorRefFrom<typeof workspaceServerLogic>;
