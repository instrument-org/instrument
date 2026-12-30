import { type EventContexts } from "./schema";

/** The memory and age of the process this runs in, as an event carries them, with its `name` where it is not main. */
export function processContext(name?: string): EventContexts["process"] {
  return {
    ...(name !== undefined && { name }),
    rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    uptimeMs: Math.round(process.uptime() * 1000),
  };
}
