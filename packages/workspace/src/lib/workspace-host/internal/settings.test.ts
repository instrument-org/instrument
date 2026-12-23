import { aiGatewayApp } from "@instrument-org/ai-gateway";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import http from "node:http";
import { type AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { createActor } from "xstate";

import { workspaceServerLogic } from "../../../logic/server";
import { type WorkspaceServerParentRef } from "../../../logic/server/types";
import { createMockAIGatewayModel } from "../../../test/helpers/mock-ai-gateway-model";
import { mainState, mainStateOf } from "../main-state";
import { type WorkspaceRPCContext } from "../../../rpc/base";
import { publisher } from "../../../rpc/publisher";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { dropsBetween, resetConnectionDrops } from "../../connection-drops";
import { simulateSandboxOff } from "../../native-sandbox";
import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";

function internal() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal;
}

const config = getWorkspaceConfig();

afterEach(() => {
  setWorkspaceConfig(config);
  simulateSandboxOff(undefined);
  resetConnectionDrops();
});

it("rewrites the running config and reports the sandbox as main asks", async () => {
  // The one object the process runs on, as its composition root publishes it.
  const running = { ...config, programsWithoutSandbox: false };
  setWorkspaceConfig(running);
  const { settings } = internal();

  await settings.allowProgramsWithoutSandbox({ allowed: true });
  expect(getWorkspaceConfig()).toBe(running);
  expect(running.programsWithoutSandbox).toBe(true);

  await settings.simulateSandboxOff({ off: "no-bubblewrap" });
  expect(await settings.sandboxOff()).toBe("no-bubblewrap");
});

it("applies what main tells it of the account and the network", async () => {
  const signedIn = publisher.subscribe("account.signedIn");
  const heard = signedIn.next();

  await internal().inbox.post(
    nextInboxBatch([
      { connected: false, at: 1000, type: "noteConnection" },
      { connected: true, at: 2000, type: "noteConnection" },
      { type: "accountSignedIn" },
    ]),
  );

  expect(dropsBetween(0, 3000)).toEqual([{ end: 2000, start: 1000 }]);
  expect((await heard).value).toEqual({ forImage: undefined });
  await signedIn.return(undefined);
});

it("wakes the sessions waiting on a video provider when main says one connected", async () => {
  const connected = publisher.subscribe("videoProvider.connected");
  const heard = connected.next();
  const forSession = {
    chatId: ChatIdSchema.parse("2026-11-27-harbor"),
    sessionId: StoreId.newSessionId(),
  };

  await internal().inbox.post(
    nextInboxBatch([{ forSession, type: "videoProviderConnected" }]),
  );

  expect((await heard).value).toEqual({ forSession });
  await connected.return(undefined);
});

it("checks an account through the model gateway this process serves, once it has the connection main told before asking", async () => {
  // A provider that answers every chat request, as a plan with usage left.
  let chatRequests = 0;
  const provider = http.createServer((request, response) => {
    request.resume();
    if (request.method === "POST") {
      chatRequests += 1;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            index: 0,
            message: { content: "OK", role: "assistant" },
          },
        ],
        created: 0,
        id: "reply",
        model: "plan-model",
        object: "chat.completion",
      }),
    );
  });
  await new Promise<void>((resolve) => {
    provider.listen(0, "127.0.0.1", resolve);
  });
  const providerConfigId = AIProviderConfigIdSchema.parse("plan");
  const providerConfig = {
    apiKey: "plan-key",
    // A listening TCP server's address is an AddressInfo.
    baseURL: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`,
    cacheIdentifier: "plan",
    id: providerConfigId,
    type: "openai-compatible",
  } satisfies AIGatewayProviderConfig.Type;
  const model = createMockAIGatewayModel({
    provider: "openai-compatible",
    providerConfigId,
    providerId: "plan-model",
  });
  // The connections as the host reads them, from its copy of main's state,
  // which has none yet.
  await internal().inbox.post(
    nextInboxBatch([
      {
        state: { ...mainStateOf(config), providerConfigs: [] },
        type: "mainState",
      },
    ]),
  );
  const running = {
    ...config,
    getAIProviderConfigs: () => mainState.current().providerConfigs,
    modelCache: { read: () => [model], write: () => undefined },
  };
  setWorkspaceConfig(running);

  // The workspace server with the gateway, as the host's workspace runs it.
  let started = () => {};
  const listening = new Promise<void>((resolve) => {
    started = resolve;
  });
  const server = createActor(workspaceServerLogic, {
    input: {
      aiGatewayApp,
      // Only told the server's events, of which this waits for the start.
      parentRef: {
        send: (event: { type: string }) => {
          if (event.type === "workspaceServer.started") {
            started();
          }
        },
      } as unknown as WorkspaceServerParentRef,
      workspaceConfig: running,
    },
  });
  server.start();
  try {
    await listening;
    // Main saved the connection and told it just before asking, in a batch
    // that reaches the host's inbox after the check does.
    const saved = nextInboxBatch([
      {
        changed: { providerConfigs: [providerConfig] },
        type: "mainStateChanged",
      },
    ]);
    const check = internal().settings.checkAccount({
      atInboxSeq: saved.seq,
      modelURI: model.uri,
    });
    await internal().inbox.post(saved);
    await expect(check).resolves.toEqual({ state: "ready" });
    expect(chatRequests).toBe(1);
  } finally {
    server.stop();
    provider.close();
  }
});
