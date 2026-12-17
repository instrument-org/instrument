import { config } from "dotenv";
import { vi } from "vitest";
config({ path: ".env.test" });

// A worker in the forks pool outlives its run when the run is killed (a hook's
// deadline, a shell timeout, Ctrl-C), and one in a test that never settles
// stays forever. It exits once the channel to the run closes, listening once
// however many test files it runs.
const exitsWithRun = Symbol.for("instrument.exitsWithRun");
if (!Reflect.has(process, exitsWithRun)) {
  Reflect.set(process, exitsWithRun, true);
  process.once("disconnect", () => process.exit(1));
}

vi.mock("electron");
