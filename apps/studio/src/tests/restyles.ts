import { cdp } from "vitest/browser";
import { z } from "zod";

const TraceEvent = z.object({
  args: z.object({ elementCount: z.number().optional() }).optional(),
  name: z.string(),
  pid: z.number(),
  tid: z.number(),
  ts: z.number(),
});

// One pair of listeners for the file: Vitest's `once` and `off` on a CDP
// session throw in its server.
let events: z.output<typeof TraceEvent>[] = [];
let traceComplete = () => {};
let listening = false;
function traceSession() {
  const session = cdp();
  if (!listening) {
    listening = true;
    session.on("Tracing.dataCollected", ({ value }: { value: unknown[] }) => {
      for (const item of value) {
        const event = TraceEvent.safeParse(item);
        if (event.success) events.push(event.data);
      }
    });
    session.on("Tracing.tracingComplete", () => traceComplete());
  }
  return session;
}

/**
 * How many elements each of Chromium's style passes restyled while `run` ran,
 * passes that restyled none left out. Read from a trace's `UpdateLayoutTree`
 * events on this page's thread: a count, which does not move with how busy the
 * machine is.
 */
export async function restylesOf(run: () => Promise<unknown>) {
  const session = traceSession();
  events = [];
  const complete = new Promise<void>((resolve) => {
    traceComplete = resolve;
  });
  await session.send("Tracing.start", {
    traceConfig: {
      includedCategories: ["devtools.timeline", "blink.user_timing"],
    },
  });
  const mark = `restyle-run-${crypto.randomUUID()}`;
  performance.mark(mark);
  await run();
  await session.send("Tracing.end");
  await complete;

  const start = events.find((event) => event.name === mark);
  if (!start) throw new Error("the trace has no mark from this page");
  return events
    .filter(
      (event) =>
        event.name === "UpdateLayoutTree" &&
        event.pid === start.pid &&
        event.tid === start.tid &&
        event.ts >= start.ts,
    )
    .map((event) => event.args?.elementCount ?? 0)
    .filter((count) => count > 0);
}
