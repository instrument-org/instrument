import { describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { recordChanged } from "../../record-changes";
import { loadModelPicks } from "../../settings/model-picks";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { createMockServices } from "../../../test/helpers/mock-services";

function events() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.events;
}

describe("the events main hears from the host", () => {
  it("hands over record changes of the kinds named", async () => {
    const id = ChatIdSchema.parse("events-kinds");
    const changes = await events().recordChanges({
      kinds: ["messages"],
      live: false,
    });
    const next = changes.next();
    recordChanged(id, "session");
    recordChanged(id, "messages");
    expect((await next).value).toEqual([{ id, kind: "messages" }]);
    await changes.return();
  });

  it("hands over record changes at most once every `everyMs`, joined", async () => {
    vi.useFakeTimers();
    try {
      const first = ChatIdSchema.parse("events-spaced-first");
      const second = ChatIdSchema.parse("events-spaced-second");
      const changes = await events().recordChanges({
        everyMs: 250,
        kinds: ["messages"],
        live: true,
      });
      recordChanged(first, "messages");
      expect((await changes.next()).value).toEqual([
        { id: first, kind: "messages" },
      ]);
      let next: unknown;
      void changes.next().then(({ value }) => {
        next = value;
      });
      recordChanged(first, "messages");
      recordChanged(second, "messages");
      await vi.advanceTimersByTimeAsync(100);
      recordChanged(first, "messages");
      await vi.advanceTimersByTimeAsync(100);
      expect(next).toBeUndefined();

      await vi.advanceTimersByTimeAsync(50);
      expect(next).toEqual([
        { id: first, kind: "messages" },
        { id: second, kind: "messages" },
      ]);
      await changes.return();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a stream once main's signal aborts", async () => {
    await loadModelPicks(getWorkspaceConfig());
    const controller = new AbortController();
    const words = await events().agent(undefined, {
      signal: controller.signal,
    });
    expect((await words.next()).value).toMatchObject({ type: "facts" });
    const after = (async () => {
      for await (const _word of words) {
        // Until it ends.
      }
    })();
    controller.abort();
    await after;
  });
});
