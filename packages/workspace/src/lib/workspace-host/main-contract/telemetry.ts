import {
  type CaptureContext,
  type CaptureExceptionFunction,
} from "@instrument-org/shared";
import {
  ExceptionProcessSchema,
  ForwardedException,
  normalize,
  processContext,
  SerializedErrorSchema,
} from "@instrument-org/shared/exceptions";
import { z } from "zod";

import { isRecord } from "../../is-record";
import { fromCrossingWireError, toCrossingWireError } from "../wire-error";
import { type ReportUnseenError } from "../../reporter";
import { type TelemetryService } from "../protocol";
import { type FromMain } from "./from-main";

/**
 * `context` as it crosses: with this process's name, memory and age, where
 * it does not say another threw the error, and its `data` copied as the
 * exception's event keeps it (`normalize`), since a value there may be one
 * no message carries.
 */
function contextAsItCrosses(context: CaptureContext = {}): CaptureContext {
  const data = context.data && normalize(context.data);
  return {
    ...context,
    ...(data !== undefined && { data: isRecord(data) ? data : { data } }),
    process: context.process ?? processContext("workspace-host"),
  };
}

/** A `ForwardedException` as it crosses: its own two fields. */
const CrossingForwardedSchema = z.object({
  process: ExceptionProcessSchema,
  serialized: SerializedErrorSchema,
});

/**
 * `error` as it crosses: a `WireError`, or, for one another process already
 * serialized (the agent's shell), that process's name with what it sent.
 */
function errorAsItCrosses(error: unknown): unknown {
  return error instanceof ForwardedException
    ? ({
        process: error.process,
        serialized: error.serialized,
      } satisfies z.input<typeof CrossingForwardedSchema>)
    : toCrossingWireError(error);
}

/**
 * Exceptions and the errors no one sees, as the host tells main: notices on
 * the link's one lane. An exception crosses as a `WireError`, so its class, own properties and cause chain reach main (`captureFromHost`).
 */
export function telemetryFromMain({
  client,
}: Pick<FromMain, "client">): Required<TelemetryService> {
  const rows = client.telemetry;
  return {
    captureException: (error, context) => {
      void rows.captureException(
        errorAsItCrosses(error),
        contextAsItCrosses(context),
      );
    },
    reportUnseenError: (error, { context, shown }) => {
      void rows.reportUnseenError(errorAsItCrosses(error), {
        context: contextAsItCrosses(context),
        shown,
      });
    },
  };
}

/**
 * Main's `captureException` for what the host captured: each error rebuilt
 * from the `WireError` it crossed as, its class restored where
 * `CROSSING_ERRORS` has it, one the agent's shell sent as the
 * `ForwardedException` it was, and captured by `capture`.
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
  report: ReportUnseenError | undefined,
): ReportUnseenError | undefined {
  return (
    report &&
    ((error, about) => {
      report(asItWasThrown(error), about);
    })
  );
}

function asItWasThrown(error: unknown): unknown {
  const forwarded = CrossingForwardedSchema.safeParse(error);
  if (forwarded.success) {
    const { process, serialized } = forwarded.data;
    return new ForwardedException(serialized, process);
  }
  const wire = SerializedErrorSchema.safeParse(error);
  return wire.success ? fromCrossingWireError(wire.data) : error;
}
