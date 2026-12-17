import http from "node:http";
import { type AddressInfo } from "node:net";
import v8 from "node:v8";
import vm from "node:vm";
import zlib from "node:zlib";

v8.setFlagsFromString("--expose-gc");
// `gc` exists only once the flag is set, and only in a context made after.
const gc = vm.runInNewContext("gc") as () => void;

/**
 * Bytes the process keeps alive, on the JavaScript heap and in buffers, once
 * everything unreachable has been collected.
 */
export function heldBytes(): number {
  gc();
  gc();
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.arrayBuffers;
}

const CHUNK_BYTES = 1024 * 1024;

/**
 * The body of a Responses request whose one message is `size` bytes long,
 * made a chunk at a time as it is read, so the test that sends it keeps no
 * copy of its own. `duplex` is what `fetch` takes a stream body only with.
 */
export function largeResponsesBody(size: number): {
  body: ReadableStream<Uint8Array>;
  duplex: "half";
} {
  const encoder = new TextEncoder();
  const parts = [
    '{"input":[{"role":"user","content":"',
    ...Array.from({ length: Math.ceil(size / CHUNK_BYTES) }, () => "a"),
    '"}],"model":"gpt-5.6-sol","stream":true}',
  ];
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const part = parts[index];
      index += 1;
      if (part === undefined) {
        controller.close();
      } else {
        controller.enqueue(
          encoder.encode(part === "a" ? "a".repeat(CHUNK_BYTES) : part),
        );
      }
    },
  });
  return { body, duplex: "half" };
}

/**
 * A provider on loopback that reads a request's body, answers with the start
 * of an event stream, and holds the reply open until `finish` is called, so a
 * test can look at what the process keeps while a reply streams. It counts
 * the bytes it was sent, and what they decode to, and keeps none of them.
 */
export async function heldReplyServer(firstEvents: string, lastEvents: string) {
  const received = { bytes: 0, contentLength: "", sentBytes: 0 };
  let replying = () => {};
  const replyStarted = new Promise<void>((resolve) => {
    replying = resolve;
  });
  let finish = () => {};
  const server = http.createServer((request, response) => {
    received.bytes = 0;
    received.sentBytes = 0;
    received.contentLength = request.headers["content-length"] ?? "";
    request.on("data", (chunk: Buffer) => {
      received.sentBytes += chunk.byteLength;
    });
    // A compressed body is counted as the bytes it decodes to.
    const decoded =
      request.headers["content-encoding"] === "zstd"
        ? request.pipe(zlib.createZstdDecompress())
        : request;
    decoded.on("data", (chunk: Buffer) => {
      received.bytes += chunk.byteLength;
    });
    decoded.on("end", () => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(firstEvents);
      finish = () => response.end(lastEvents);
      replying();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    close: () => server.close(),
    finish: () => finish(),
    received,
    replyStarted,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}
