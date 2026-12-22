import { createHostedLimiter } from "@instrument-org/ai-gateway";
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
