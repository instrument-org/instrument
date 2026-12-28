import { beforeEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { actionLog } from "../../actions/log";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { createMockServices } from "../../../test/helpers/mock-services";
import {
  forgetRecordedActions,
  RECORDED_HISTORY,
  recordActions,
} from "../../../test/helpers/recorded-actions";

function activity() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      personData: RECORDED_HISTORY,
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.activity;
}

beforeEach(() => {
  forgetRecordedActions();
});

describe("the action log main reaches through the host", () => {
  it("is read together with the app's history, in either order", async () => {
    const at = Date.parse("2026-11-05T14:30:00Z");
    recordActions([
      [at, { kind: "folder", path: "/Users/mac-user/Taxes" }],
      [at + 1000, { kind: "page", url: "https://irs.gov/" }],
    ]);
    const log = activity();
    const folder = { kind: "folder" };
    const page = { kind: "page", url: "https://irs.gov/" };

    expect(await log.readActions({ since: 0 })).toMatchObject([folder, page]);
    expect(
      await log.readActionsNewestFirst({
        limit: 10,
        since: 0,
        skip: 0,
        until: at + 2000,
      }),
    ).toMatchObject({ actions: [page, folder] });
  });

  it("clears the kinds main picked, a capped line by the kind it left out", async () => {
    const log = activity();
    expect(
      await log.recordAction({
        action: { kind: "folder", path: "/Users/mac-user/Documents" },
      }),
    ).toBe(true);
    await log.recordAction({
      action: { kind: "edit", path: "/Users/mac-user/Documents/list.md" },
    });
    const at = new Date().toISOString();
    actionLog().recordPast([
      { at, dropped: 2, kind: "capped", of: "edit" },
      { at, dropped: 1, kind: "capped", of: "day" },
    ]);

    await log.clearActions({
      kinds: { edit: true, folder: false },
      otherKinds: false,
    });

    const left = (await log.readActions({ since: 0 })).filter(
      (action) => action.kind !== "permission",
    );
    expect(left).toMatchObject([
      { kind: "folder" },
      { kind: "capped", of: "day" },
    ]);
  });

  it("takes a kind it was not told of by `otherKinds`", async () => {
    const log = activity();
    await log.recordAction({ action: { kind: "screen", name: "Apps" } });

    await log.clearActions({ kinds: {}, otherKinds: true });

    expect(
      (await log.readActions({ since: 0 })).filter(
        (action) => action.kind === "screen",
      ),
    ).toEqual([]);
  });
});
