import {
  createHostedLimiter,
  type HostedRelease,
} from "@instrument-org/ai-gateway";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type HostedLeases, type WorkspaceConfig } from "../../../types";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { mainClientOver, mainLinkOver, serveMain, servicesFromMain } from ".";
import { type MainState } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/**
 * Main's hosted limiter, admitting one request at a time, with its leases;
 * `granted` runs as main grants each one, before its answer is sent.
 */
function makeConfig({ granted }: { granted?: () => void } = {}) {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  const releases = new Map<string, HostedRelease>();
  const released: unknown[] = [];
  let leases = 0;
  const hostedLimiter: HostedLeases = {
    acquire: async (request, options) => {
      const release = await limiter.acquire({
        ...request,
        signal: options?.signal,
      });
      leases += 1;
      const lease = request.lease ?? `lease-${leases}`;
      releases.set(lease, release);
      granted?.();
      return { lease };
    },
    release: (ended) => {
      released.push(ended);
      releases.get(ended.lease)?.({ refusal: ended.refusal });
      releases.delete(ended.lease);
    },
  };
  const config: Partial<WorkspaceConfig> = {
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    captureException: () => undefined,
    hostedLimiter,
    isHostedFeatureAvailable: () => false,
    isPlatformSearchForEveryModel: () => true,
  };
  // Only the members above are reached.
  return { config: config as WorkspaceConfig, limiter, released };
}

/** The host's services from main over a node MessageChannel, with its copy of main's state. */
function linked(config: WorkspaceConfig) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(serveMain(servicesOfConfig(config)), channel.port2, {});
  const { client } = overPort(channel.port1);
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(config));
  return {
    channel,
    host: servicesFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      modelCaches: NOOP_MODEL_CACHES,
      start: {
        canAnswerTabAsks: true,
        hasCamera: true,
        hasPersonHistory: true,
        hasWindow: true,
      },
      state,
    }),
    state,
  };
}

describe("the hosted limiter over a port", () => {
  it("leases a slot of main's limiter, and frees it through the notice lane with the refusal", async () => {
    const { config, limiter, released } = makeConfig();
    const { host } = linked(config);

    const { lease } = await host.hosted.hostedLimiter!.acquire({
      key: "session-1",
      lane: "priority",
    });
    expect(limiter.snapshot()).toMatchObject({ inFlight: 1 });

    host.hosted.hostedLimiter!.release({ lease, refusal: "concurrency-limit" });
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ inFlight: 0 });
    });
    expect(released).toEqual([{ lease, refusal: "concurrency-limit" }]);
  });

  it("grants a chat's own request before its task's that came first", async () => {
    const { config, limiter } = makeConfig();
    const { host } = linked(config);
    const { lease } = await host.hosted.hostedLimiter!.acquire({
      key: "session-2",
    });
    const granted: string[] = [];
    const task = host.hosted
      .hostedLimiter!.acquire({ ahead: false, key: "session-1" })
      .then((grant) => {
        granted.push("task");
        host.hosted.hostedLimiter!.release(grant);
      });
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ queued: 1 });
    });
    const own = host.hosted
      .hostedLimiter!.acquire({ ahead: true, key: "session-1" })
      .then((grant) => {
        granted.push("own");
        host.hosted.hostedLimiter!.release(grant);
      });
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ queued: 2 });
    });

    host.hosted.hostedLimiter!.release({ lease });
    await Promise.all([task, own]);

    expect(granted).toEqual(["own", "task"]);
  });

  it("takes a request out of main's queue once its signal aborts", async () => {
    const { config, limiter } = makeConfig();
    const { host } = linked(config);
    await host.hosted.hostedLimiter!.acquire({ key: "session-1" });

    const controller = new AbortController();
    const waiting = host.hosted.hostedLimiter!.acquire(
      { key: "session-2" },
      { signal: controller.signal },
    );
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ queued: 1 });
    });
    controller.abort(new Error("stopped"));

    await expect(waiting).rejects.toThrow("stopped");
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 0 });
    });
  });

  it("frees a slot main granted to a request whose signal aborted before the host read the grant", async () => {
    const controller = new AbortController();
    const { config, limiter, released } = makeConfig({
      granted: () => {
        controller.abort(new Error("stopped"));
      },
    });
    const { host } = linked(config);

    await expect(
      host.hosted.hostedLimiter!.acquire(
        { key: "session-1" },
        { signal: controller.signal },
      ),
    ).rejects.toThrow("stopped");

    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ inFlight: 0 });
    });
    expect(released).toHaveLength(1);
  });

  it("takes a request out of main's queue once the link closes", async () => {
    const { config, limiter } = makeConfig();
    const { channel, host } = linked(config);
    await host.hosted.hostedLimiter!.acquire({ key: "session-1" });

    // As the model proxy acquires, with its request's signal, which the
    // host never aborts here.
    const waiting = host.hosted.hostedLimiter!.acquire(
      { key: "session-2" },
      { signal: new AbortController().signal },
    );
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ queued: 1 });
    });
    channel.port1.close();

    await expect(waiting).rejects.toThrow();
    await vi.waitFor(() => {
      expect(limiter.snapshot()).toMatchObject({ queued: 0 });
    });
  });
});

describe("the hosted features", () => {
  it("are read from the host's copy of main's state", () => {
    const { config } = makeConfig();
    const { host, state } = linked(config);

    expect(host.hosted.isHostedFeatureAvailable?.("decisions")).toBe(false);
    expect(host.hosted.isPlatformSearchForEveryModel?.()).toBe(true);

    state.update({ hosted: { available: {}, searchForEveryModel: false } });
    expect(host.hosted.isHostedFeatureAvailable?.("decisions")).toBeUndefined();
    expect(host.hosted.isPlatformSearchForEveryModel?.()).toBe(false);
  });
});
