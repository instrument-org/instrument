// The stand-in model an instance boots with (studio-drive.mjs boot), run as a
// process of its own so it lasts as long as the instance rather than one
// command. Prints its address as one JSON line, then serves until the process
// it watches (the instance's dev server) is gone.
//
//   node stand-in-server.mjs <pid to watch>

import { startModelStub } from "./model-stub.mjs";

const watched = Number(process.argv[2]);
const stub = await startModelStub([]);
process.stdout.write(`${JSON.stringify({ baseURL: stub.baseURL, modelId: stub.modelId })}\n`);

setInterval(() => {
  try {
    process.kill(watched, 0);
  } catch {
    process.exit(0);
  }
}, 2000);
