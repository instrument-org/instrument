#!/usr/bin/env node
// A native messaging host that answers each message with { echo: message },
// framed as Chrome frames them, and exits when its input closes.
let received = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  received = Buffer.concat([received, chunk]);
  while (received.length >= 4) {
    const length = received.readUInt32LE(0);
    if (received.length < 4 + length) break;
    const message = received.subarray(4, 4 + length).toString("utf8");
    received = received.subarray(4 + length);
    const body = Buffer.from(`{"echo":${message}}`, "utf8");
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
process.stdin.on("end", () => process.exit(0));
