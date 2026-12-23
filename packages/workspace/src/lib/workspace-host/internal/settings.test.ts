import { afterEach, expect, it } from "vitest";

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
