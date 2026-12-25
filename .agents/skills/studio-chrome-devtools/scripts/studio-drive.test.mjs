// node --test .agents/skills/studio-chrome-devtools/scripts/studio-drive.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * A debug endpoint with one app window that answers every CDP call with
 * `undefined` and answers a close frame with its own, then leaves the
 * connection open, as Electron on Linux does for the connection `boot` holds.
 */
async function startEndpoint() {
  const sockets = new Set();
  const server = createServer((request, response) => {
    const { port } = server.address();
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify(
        request.url === "/json/list"
          ? [
              {
                type: "page",
                url: "http://localhost:5173/renderer/index.html",
                webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/app`,
              },
            ]
          : {},
      ),
    );
  });
  server.on("upgrade", (request, socket) => {
    sockets.add(socket);
    // The command's exit resets the connection it left open.
    socket.on("error", () => {});
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buffered = Buffer.alloc(0);
    socket.on("data", (data) => {
      buffered = Buffer.concat([buffered, data]);
      // Client frames are masked; these are all short enough for the 16-bit length.
      while (buffered.length >= 6) {
        const opcode = buffered[0] & 0x0f;
        let length = buffered[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          length = buffered.readUInt16BE(2);
          offset = 4;
        }
        if (buffered.length < offset + 4 + length) {
          return;
        }
        const mask = buffered.subarray(offset, offset + 4);
        const payload = Buffer.from(
          buffered.subarray(offset + 4, offset + 4 + length).map((byte, index) => byte ^ mask[index % 4]),
        );
        buffered = buffered.subarray(offset + 4 + length);
        if (opcode === 0x8) {
          socket.write(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
        } else if (opcode === 0x1) {
          const { id } = JSON.parse(payload.toString("utf8"));
          const reply = Buffer.from(JSON.stringify({ id, result: { result: { type: "undefined" } } }));
          socket.write(
            Buffer.concat([
              reply.length < 126
                ? Buffer.from([0x81, reply.length])
                : Buffer.from([0x81, 126, reply.length >> 8, reply.length & 0xff]),
              reply,
            ]),
          );
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: server.address().port,
    close: () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      server.close();
    },
  };
}

test("a command exits once its result is written, when the app leaves its closed connection open", async () => {
  const endpoint = await startEndpoint();
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("studio-drive.mjs", import.meta.url)), "js", "--port", String(endpoint.port), "1"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
  });
  // Far past what the command takes; it only bounds the failure.
  const bound = setTimeout(() => child.kill("SIGKILL"), 20_000);
  try {
    const [code, signal] = await once(child, "exit");
    assert.equal(signal, null, `still running 20 s after it printed: ${output}`);
    assert.equal(code, 0);
  } finally {
    clearTimeout(bound);
    endpoint.close();
  }
});
