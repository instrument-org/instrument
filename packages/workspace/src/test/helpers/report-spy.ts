import { type CaptureExceptionFunction } from "@instrument-org/shared";
import { onTestFinished, vi } from "vitest";

import { installReporter } from "../../lib/reporter";

/**
 * A spy installed as this process's reporter for the rest of the test,
 * which then gets back the reporter it had. Called inside a test.
 */
export function spyOnReports() {
  const spy = vi.fn<CaptureExceptionFunction>();
  onTestFinished(installReporter(spy));
  return spy;
}
