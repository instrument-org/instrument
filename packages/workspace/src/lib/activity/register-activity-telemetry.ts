import { registerTelemetry } from "ai";

import { activityRecorder } from "./record";

let registered = false;

/**
 * Records every AI SDK call that passes no telemetry of its own, as Other.
 * A call that passes `activityTelemetry` replaces this one, so nothing is
 * counted twice. Kept out of `record.ts`, which main loads for the model
 * calls it makes itself, so main loads none of the AI SDK.
 */
export function registerActivityTelemetry() {
  if (registered) {
    return;
  }
  registered = true;
  registerTelemetry(activityRecorder({ purpose: "other" }));
}
