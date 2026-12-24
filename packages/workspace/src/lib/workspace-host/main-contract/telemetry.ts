import {
  type CaptureContext,
  type CaptureExceptionFunction,
} from "@instrument-org/shared";
import {
  normalize,
  SerializedErrorSchema,
} from "@instrument-org/shared/exceptions";

import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { isRecord } from "../../is-record";
import { fromCrossingWireError, toCrossingWireError } from "../wire-error";
import { type FromMain } from "./from-main";
import { rowsFromMain } from "../crossing";
import { telemetryRows } from "../protocol";

/**
 * `context` as it crosses: its `data` copied as the exception's event keeps
 * it (`normalize`), since a value there may be one no message carries.
 */
function contextAsItCrosses(context: CaptureContext): CaptureContext {
  if (context.data === undefined) {
    return context;
  }
  const data = normalize(context.data);
  return { ...context, data: isRecord(data) ? data : { data } };
}

/**
 * Exceptions, the errors no one sees and the platform's refusals, as the host
 * tells main: notices on the link's one lane. An exception crosses as a `WireError`, so its class,
 * own properties and cause chain reach main (`captureFromHost`).
 */
export function telemetryFromMain({
  config,
  say,
}: FromMain): Pick<
  WorkspaceInput,
  "captureException" | "reportPlatformRefusal" | "reportUnseenError"
> {
  const rows = rowsFromMain<WorkspaceConfig, typeof telemetryRows>(
    telemetryRows,
    config,
    say,
  );
  return {
    captureException: (error, context) => {
      void rows.captureException(
        toCrossingWireError(error),
        context && contextAsItCrosses(context),
      );
    },
    reportPlatformRefusal: (...args) => {
      void rows.reportPlatformRefusal(...args);
    },
    reportUnseenError: (error, surface, context) => {
      void rows.reportUnseenError(
        toCrossingWireError(error),
        surface,
        context && contextAsItCrosses(context),
      );
    },
  };
}

/**
 * Main's `captureException` for what the host captured: each error rebuilt
 * from the `WireError` it crossed as, its class restored where
 * `CROSSING_ERRORS` has it, and captured by `capture`.
 */
export function captureFromHost(
  capture: CaptureExceptionFunction,
): CaptureExceptionFunction {
  return (error, context) => {
    capture(asItWasThrown(error), context);
  };
}

/** Main's `reportUnseenError` for what the host reports, each error rebuilt as `captureFromHost` does. */
export function reportUnseenFromHost(
  report: WorkspaceConfig["reportUnseenError"],
): WorkspaceConfig["reportUnseenError"] {
  return (
    report &&
    ((error, surface, context) => {
      report(asItWasThrown(error), surface, context);
    })
  );
}

function asItWasThrown(error: unknown): unknown {
  const wire = SerializedErrorSchema.safeParse(error);
  return wire.success ? fromCrossingWireError(wire.data) : error;
}
