import { createHostedLimiter } from "@instrument-org/ai-gateway/electron";
import { expect, it } from "vitest";

import { hostedLeases } from "./hosted-limiter";

it("holds a slot for each lease until its release, which carries the refusal", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 4, perMinute: 100 },
  });
  const leases = hostedLeases(limiter);

  const first = await leases.acquire({ key: "a" });
  const second = await leases.acquire({ key: "b" });
  expect(first.lease).not.toBe(second.lease);
  expect(limiter.snapshot()).toMatchObject({ ceiling: 4, inFlight: 2 });

  leases.release({ lease: first.lease, refusal: "concurrency-limit" });
  // A lease released again frees nothing more.
  leases.release({ lease: first.lease });
  expect(limiter.snapshot()).toMatchObject({ ceiling: 1, inFlight: 1 });
});

it("rejects a request whose signal aborts while it waits", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  const leases = hostedLeases(limiter);
  await leases.acquire({ key: "a" });

  const controller = new AbortController();
  const waiting = leases.acquire({ key: "b" }, { signal: controller.signal });
  controller.abort(new Error("gave up"));

  await expect(waiting).rejects.toThrow("gave up");
  expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 0 });
});

it("takes a request out of the queue when the lease it named is released", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  const leases = hostedLeases(limiter);
  await leases.acquire({ key: "a" });

  const waiting = leases.acquire({ key: "b", lease: "lease-b" });
  leases.release({ lease: "lease-b" });

  await expect(waiting).rejects.toThrow("released while it waited");
  expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 0 });
});

it("gives back a slot granted in the turn its lease is released", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  const leases = hostedLeases(limiter);
  const { lease } = await leases.acquire({ key: "a" });
  const waiting = leases.acquire({ key: "b", lease: "lease-b" });

  leases.release({ lease });
  leases.release({ lease: "lease-b" });

  await expect(waiting).rejects.toThrow("released while it waited");
  expect(limiter.snapshot()).toMatchObject({ inFlight: 0, queued: 0 });
});

it("releases every lease of a link when it closes, so a request waiting behind one goes ahead", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  const link = new AbortController();
  const fromHost = hostedLeases(limiter, { closed: link.signal });
  await fromHost.acquire({ key: "a" });
  const fromMain = hostedLeases(limiter);
  const waiting = fromMain.acquire({ key: "b" });
  expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 1 });

  link.abort();

  await expect(waiting).resolves.toMatchObject({ lease: expect.any(String) });
  expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 0 });
});

it("takes a link's waiting request out of the queue when it closes", async () => {
  const limiter = createHostedLimiter({
    limits: { maxInFlight: 1, perMinute: 100 },
  });
  await hostedLeases(limiter).acquire({ key: "a" });
  const link = new AbortController();
  const waiting = hostedLeases(limiter, { closed: link.signal }).acquire({
    key: "b",
  });

  link.abort(new Error("the host went away"));

  await expect(waiting).rejects.toThrow("the host went away");
  expect(limiter.snapshot()).toMatchObject({ inFlight: 1, queued: 0 });
});
