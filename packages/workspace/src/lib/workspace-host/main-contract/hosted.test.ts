import {
  createHostedLimiter,
  type HostedRelease,
} from "@instrument-org/ai-gateway";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type HostedLeases } from "../../../types";
import { unavailableWebSearchClient } from "../../../schemas/web-search";
import { createSnapshot } from "../../snapshot";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver, servicesFromMain } from ".";
import { serveMain } from "./serve-main";
import { type HostServices, type MainState } from "../protocol";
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
function makeMain({ granted }: { granted?: () => void } = {}) {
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
  const main = standInMain({
    hosted: {
      hostedLimiter,
      isHostedFeatureAvailable: () => false,
      isPlatformSearchForEveryModel: () => true,
      webSearch: unavailableWebSearchClient,
    },
  });
  return { main, limiter, released };
}

/** The host's services from main over a node MessageChannel, with its copy of main's state. */
function linked(main: HostServices) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(serveMain(mainServicesOf(main)), channel.port2, {});
  const { client } = overPort(channel.port1);
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(main));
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
    const { main, limiter, released } = makeMain();
    const { host } = linked(main);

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
    const { main, limiter } = makeMain();
    const { host } = linked(main);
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
    const { main, limiter } = makeMain();
    const { host } = linked(main);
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
    const { main, limiter, released } = makeMain({
      granted: () => {
        controller.abort(new Error("stopped"));
      },
    });
    const { host } = linked(main);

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
    const { main, limiter } = makeMain();
    const { channel, host } = linked(main);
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
    const { main } = makeMain();
    const { host, state } = linked(main);

    expect(host.hosted.isHostedFeatureAvailable?.("decisions")).toBe(false);
    expect(host.hosted.isPlatformSearchForEveryModel?.()).toBe(true);

    state.update({ hosted: { available: {}, searchForEveryModel: false } });
    expect(host.hosted.isHostedFeatureAvailable?.("decisions")).toBeUndefined();
    expect(host.hosted.isPlatformSearchForEveryModel?.()).toBe(false);
  });
});
