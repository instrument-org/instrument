import { os, type RouterClient } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { LinkClosedError, overPort, serveOnPort } from "./link";

/** What the serving side of one link saw of its calls. */
type Served = { aborted: unknown[]; started: string[] };

/** Rejects once `signal` aborts, with its reason, after noting it. */
function untilAborted(
  served: Served,
  signal: AbortSignal | undefined,
): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => {
      served.aborted.push(signal.reason);
      reject(signal.reason as Error);
    });
  });
}

const base = os.$context<{ served: Served }>();
const router = {
  blob: base.handler(async ({ input }) => ({
    arrivedAsBlob: input instanceof Blob,
    blob: new Blob([`${await (input as Blob).text()} back`]),
  })),
  bytes: base.handler(({ input }) => ({
    arrivedAsBytes: input instanceof Uint8Array,
    bytes: input,
  })),
  echo: base.handler(({ input }) => input),
  hang: base.handler(({ context: { served }, signal }) => {
    served.started.push("hang");
    return untilAborted(served, signal);
  }),
  numbers: base.handler(async function* ({ context: { served }, signal }) {
    yield 1;
    yield new Uint8Array([2]);
    served.started.push("numbers");
    await untilAborted(served, signal);
  }),
};

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

function linked() {
  const channel = new MessageChannel();
  channels.push(channel);
  const served: Served = { aborted: [], started: [] };
  const server = serveOnPort(router, channel.port2, { served });
  const { client, closed } = overPort<RouterClient<typeof router>>(
    channel.port1,
  );
  /** Resolves once the serving side has started the call named `name`. */
  const started = async (name: string): Promise<void> => {
    while (!served.started.includes(name)) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { channel, client, closed, served, server, started };
}

describe("a link over a port", () => {
  it("answers a call", async () => {
    const { client } = linked();
    await expect(client.echo({ a: [1, "two"] })).resolves.toEqual({
      a: [1, "two"],
    });
  });

  it("copies binary data across, arriving as itself and equal", async () => {
    const { client } = linked();
    const sent = new Uint8Array([0, 1, 254, 255]);
    const answer = await client.bytes(sent);
    expect(answer.arrivedAsBytes).toBe(true);
    expect(answer.bytes).toBeInstanceOf(Uint8Array);
    expect(answer.bytes).not.toBe(sent);
    expect(answer.bytes).toEqual(sent);
  });

  it("carries a Blob both ways", async () => {
    const { client } = linked();
    const answer = await client.blob(new Blob(["sent"]));
    expect(answer.arrivedAsBlob).toBe(true);
    expect(answer.blob).toBeInstanceOf(Blob);
    await expect(answer.blob.text()).resolves.toBe("sent back");
  });

  it("reads a stream, its binary items arriving as themselves", async () => {
    const { client } = linked();
    const stream = await client.numbers();
    const items: unknown[] = [];
    for await (const item of stream) {
      items.push(item);
      if (items.length === 2) {
        break;
      }
    }
    expect(items).toEqual([1, new Uint8Array([2])]);
    expect(items[1]).toBeInstanceOf(Uint8Array);
  });

  it.each([
    ["an abort", new DOMException("Stopped", "AbortError")],
    ["a timeout", new DOMException("Took too long", "TimeoutError")],
  ])(
    "fails a call with its signal's reason on %s, and aborts the serving side",
    async (_, reason) => {
      const { client, served, started } = linked();
      const controller = new AbortController();
      const call = client.hang(undefined, { signal: controller.signal });
      await started("hang");
      controller.abort(reason);
      await expect(call).rejects.toBe(reason);
      await expect.poll(() => served.aborted).toHaveLength(1);
    },
  );

  it("fails calls in flight, streams being read and later calls once the far port closes", async () => {
    const { channel, client, closed, served, server, started } = linked();
    const call = client.hang();
    const stream = await client.numbers();
    await stream.next();
    await stream.next();
    const reading = stream.next();
    await started("hang");
    await started("numbers");

    channel.port2.close();

    await expect(call).rejects.toBeInstanceOf(LinkClosedError);
    await expect(reading).rejects.toBeInstanceOf(LinkClosedError);
    expect(closed.aborted).toBe(true);
    expect(server.closed.aborted).toBe(true);
    await expect(client.echo("after")).rejects.toBeInstanceOf(LinkClosedError);
    await expect.poll(() => served.aborted).toHaveLength(2);
  });
});
