import { serve, type ServerType } from "@hono/node-server";
import { type AIGatewayApp } from "@instrument-org/ai-gateway";
import { listenWithPortFallback } from "@instrument-org/shared";
import { type ActorRefFrom, type AnyEventObject, fromCallback } from "xstate";

import { type WorkspaceServices } from "../../lib/workspace-services";
import { aiGatewayFetchOf } from "../ai-gateway";
import { setAIGatewayFetch } from "../ai-gateway-fetch";
import { DEFAULT_APPS_SERVER_PORT, LOOPBACK_HOST } from "./constants";
import { setupCdpWebSocketBridge } from "./routes/cdp-sockets";
import { type WorkspaceServerParentRef } from "./types";
import { setWorkspaceServerPort } from "./url";
import { report } from "../../lib/reporter";

/**
 * The loopback server, which carries only the CDP bridge agent-browser drives
 * a guest through (a WebSocket upgrade; any other request is answered 404),
 * started with the model gateway installed in this process
 * (`aiGatewayFetch`), which every model call is handed to without a network
 * hop. It serves no files; a page on this computer opens at its `file://`
 * address for the person and the agent alike.
 */
export const workspaceServerLogic = fromCallback<
  AnyEventObject,
  {
    aiGatewayApp: AIGatewayApp;
    parentRef: WorkspaceServerParentRef;
    services: Pick<
      WorkspaceServices,
      "browser" | "hosted" | "models" | "tabHost" | "workspace"
    >;
  }
>(({ input }) => {
  const { browser, hosted, models, tabHost, workspace } = input.services;
  setAIGatewayFetch(
    aiGatewayFetchOf({ aiGatewayApp: input.aiGatewayApp, hosted, models }),
  );

  let server: null | ServerType = null;

  void listenWithPortFallback({
    basePort: DEFAULT_APPS_SERVER_PORT,
    listen: (port) =>
      serve({
        fetch: () => new Response(null, { status: 404 }),
        hostname: LOOPBACK_HOST,
        port,
      }),
  })
    .then(({ port, server: startedServer }) => {
      server = startedServer;
      setWorkspaceServerPort(port);

      // A socket error on a listening server is otherwise an uncaught
      // exception, which ends a process with no listener for one and reaches
      // the host's listener (`reportProcessErrors`) with nothing naming the server.
      startedServer.on("error", (error) => {
        report(new Error("Workspace server error", { cause: error }));
      });

      setupCdpWebSocketBridge({
        browser,
        server: startedServer,
        tabHost,
        workspace,
        workspaceRef: input.parentRef,
      });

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
    setAIGatewayFetch(undefined);
    if (server) {
      server.close();
    }
  };
});

export type WorkspaceServerActorRef = ActorRefFrom<typeof workspaceServerLogic>;
