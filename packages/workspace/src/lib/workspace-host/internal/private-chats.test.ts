import { expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

function privateChats() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.privateChats;
}

it("answers no private chats, then follows until main stops", async () => {
  const stop = new AbortController();
  const ids = await privateChats().live(undefined, { signal: stop.signal });

  expect(await ids.next()).toEqual({ done: false, value: [] });
  const next = ids.next();
  stop.abort();
  await expect(next).resolves.toMatchObject({ done: true });
});
