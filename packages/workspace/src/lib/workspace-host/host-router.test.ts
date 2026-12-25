import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../rpc/base";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig } from "../workspace-config";
import { hostClientInProcess } from "../../test/helpers/host-client-in-process";
import { applyInbox } from "./internal/inbox";
import { ChatIdSchema } from "../../schemas/chat-id";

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

describe("the procedures main shares across the host's groups", () => {
  it("answer through the in-process client with what crosses a port", async () => {
    await seedApp("notes", {
      name: "Notes",
      setup: {
        auth: { kind: "none" },
        type: "mcp",
        url: "https://mcp.example.com",
      },
    });
    const { internal } = hostClientInProcess(context());

    expect(
      (await internal.appStore.listApps()).apps.map((app) => app.slug),
    ).toEqual(["notes"]);
    expect(await internal.appStore.loadApp({ slug: "notes" })).toMatchObject({
      app: { name: "Notes", slug: "notes" },
    });
    expect(await internal.appStore.loadApp({ slug: "gone" })).toMatchObject({
      error: { reason: "not-found" },
    });
    expect(await internal.appStore.listServicesToSetUp()).toEqual([]);
    expect(await internal.appStore.readConnection({ slug: "notes" })).toBe(
      undefined,
    );
    expect(await internal.appSignIns.pendingSignIn({ state: "unknown" })).toBe(
      undefined,
    );
    expect(
      await internal.chatInfo.chatModelURI({
        chatId: ChatIdSchema.parse("never-started"),
      }),
    ).toBe(undefined);
  });
});

describe("applyInbox", () => {
  it("applies each message in order, after the one before it finishes", async () => {
    const applied: string[] = [];
    const byType = {
      slow: async (message: { n: number }) => {
        await new Promise((resolve) => setImmediate(resolve));
        applied.push(`slow ${message.n}`);
      },
      fast: (message: { n: number }) => {
        applied.push(`fast ${message.n}`);
      },
    };
    const messages = [
      { n: 1, type: "slow" },
      { n: 2, type: "fast" },
    ];
    await applyInbox(messages, context(), byType);
    expect(applied).toEqual(["slow 1", "fast 2"]);
  });

  it("applies the rest of a batch past one that fails, capturing its type", async () => {
    const applied: number[] = [];
    const captureException = vi.fn();
    const byType = {
      fails: () => {
        throw new Error("no such tab");
      },
      noted: (message: { n: number }) => {
        applied.push(message.n);
      },
    };
    const messages = [
      { n: 1, type: "noted" },
      { type: "fails" },
      { type: "gone" },
      { n: 2, type: "noted" },
    ];
    await applyInbox(
      messages,
      {
        ...context(),
        workspaceConfig: { ...getWorkspaceConfig(), captureException },
      },
      byType,
    );
    expect(applied).toEqual([1, 2]);
    expect(captureException.mock.calls).toEqual([
      [new Error("no such tab"), { area: "inbox", data: { type: "fails" } }],
      [
        new Error('The host has no inbox for "gone"'),
        { area: "inbox", data: { type: "gone" } },
      ],
    ]);
  });
});
