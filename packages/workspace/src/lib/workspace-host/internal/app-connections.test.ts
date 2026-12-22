import { beforeEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { forgetApps, seedApp } from "../../../test/helpers/seed-app";
import { getAppCatalog, resetServedAppCatalog } from "../../apps/catalog";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";

function context(): WorkspaceRPCContext {
  return {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

beforeEach(async () => {
  await forgetApps();
});

describe("the app connections main records through the host", () => {
  it("records a connection the store then reads", async () => {
    await seedApp("notes", {
      name: "Notes",
      setup: {
        auth: { kind: "none" },
        type: "mcp",
        url: "https://mcp.example.com",
      },
    });
    const { internal } = hostClientInProcess(context());

    await internal.appConnections.recordConnection({
      patch: { error: "refused", status: "needs-sign-in" },
      slug: "notes",
    });

    expect(
      await internal.appStore.readConnection({ slug: "notes" }),
    ).toMatchObject({ error: "refused", status: "needs-sign-in" });
  });

  it("answers a sign-in nobody waits on with why, as what crosses a port", async () => {
    const { internal } = hostClientInProcess(context());

    expect(
      await internal.appConnections.completeMcpOAuth({
        code: "code",
        state: "unknown",
      }),
    ).toEqual({
      error: {
        message:
          "No pending sign-in matches this callback (it may have expired or been superseded).",
        reason: "unauthorized",
      },
    });
  });
});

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
