import { beforeEach, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { setChatSchedule } from "../../chat-settings";
import { setWorkspaceRef } from "../../workspace-ref";
import { getWorkspaceConfig } from "../../workspace-config";
import { workspacePlaces } from "../../workspace-places";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { recordingWorkspace } from "../../../test/helpers/recording-workspace";
import { createMockServices } from "../../../test/helpers/mock-services";

beforeEach(() => {
  // A workspace with no agent at work, which is all a chat's row reads of it.
  // The cast stands in for the actor the rows never read more of.
  setWorkspaceRef(recordingWorkspace());
});

function tray() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test starting a
    // workspace it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.tray;
}

it("hands the menu bar only the chats its menu can show, with what crosses a port", async () => {
  const idle = await chatFor(StoreId.newSessionId());
  const scheduled = await chatFor(StoreId.newSessionId());
  (
    await setChatSchedule(scheduled, {
      name: "Every day",
      paused: true,
      rule: { start: "2099-01-01T08:00:00", timeZone: "America/New_York" },
      runsOn: workspacePlaces().deviceId,
    })
  )._unsafeUnwrap();
  const stop = new AbortController();

  let listed: string[] = [];
  for await (const list of await tray().view(undefined, {
    signal: stop.signal,
  })) {
    listed = list.map(({ id }) => id);
    break;
  }
  stop.abort();

  expect(listed).toContain(scheduled);
  expect(listed).not.toContain(idle);
});
