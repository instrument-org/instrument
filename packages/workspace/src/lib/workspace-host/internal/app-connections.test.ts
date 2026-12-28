import { describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { getAppCatalog, resetServedAppCatalog } from "../../apps/catalog";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";
import { createMockServices } from "../../../test/helpers/mock-services";

function context(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices(),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

describe("the served app catalog main tells the host", () => {
  it("is used in the host's copy of the directory", async () => {
    const linear = getAppCatalog().filter(({ slug }) => slug === "linear");
    const { internal } = hostClientInProcess(context());
    try {
      await internal.inbox.post(
        nextInboxBatch([
          {
            document: {
              entries: linear,
              entriesHash: "served",
              revision: "2999-01-01T00:00:00Z",
            },
            type: "applyServedAppCatalog",
          },
        ]),
      );
      expect(getAppCatalog()).toEqual(linear);
    } finally {
      resetServedAppCatalog();
    }
  });
});
