import { describe, expect, it } from "vitest";

import { createEventStream } from "./event-stream";

async function readAll<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const read: T[] = [];
  for await (const value of stream) {
    read.push(value);
  }
  return read;
}

describe("createEventStream", () => {
  it("reads what was pushed before and after it asked, in order, up to the end", async () => {
    const { end, push, stream } = createEventStream<number>(
      new AbortController().signal,
    );
    push(1);
    const reading = readAll(stream);
    push(2);
    push(3);
    end();
    push(4);
    expect(await reading).toEqual([1, 2, 3]);
  });

  it("ends at once when its signal aborts, dropping what was not read", async () => {
    const aborts = new AbortController();
    const { push, stream } = createEventStream<number>(aborts.signal);
    push(1);
    aborts.abort();
    push(2);
    expect(await readAll(stream)).toEqual([]);
  });
});
