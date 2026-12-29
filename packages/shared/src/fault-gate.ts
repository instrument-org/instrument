import { AsyncLocalStorage } from "node:async_hooks";

import { createRepeatLimiter } from "./repeat-limiter";

/** How long the limits below count over. */
const FAULT_INTERVAL_MS = 60_000;

/** How often one problem, by fingerprint, is recorded per interval. */
const RECORDS_PER_FAULT = 5;

/** How many records of any problem are made per interval. */
const RECORDS_PER_INTERVAL = 30;

// A failed write to a stream: stdout or stderr gone (EPIPE), a terminal that
// closed under a running process (EIO), a descriptor no longer open (EBADF),
// a full disk (ENOSPC).
const WRITE_FAILURE_CODES = new Set(["EBADF", "EIO", "ENOSPC", "EPIPE"]);
const BROKEN_STREAM_CODES = new Set(["EBADF", "EIO", "EPIPE"]);

function writeFailureCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "syscall" in error &&
    error.syscall === "write" &&
    typeof error.code === "string" &&
    WRITE_FAILURE_CODES.has(error.code)
  ) {
    return error.code;
  }
  return undefined;
}

export type FaultGate = ReturnType<typeof createFaultGate>;

/**
 * What stands between an error nothing caught and its report, in a process
 * that goes on after one: the reentrancy guard, the write-failure check, and
 * the repeat limits. One per process.
 */
export function createFaultGate({
  onBrokenStream,
  warn,
}: {
  /** A write to a stream that is gone failed. */
  onBrokenStream?: () => void;
  /** Logs what the gate leaves out, once a kind. */
  warn: (...args: unknown[]) => void;
}) {
  // Set for the whole of a report, and inherited by every timer, tick and
  // promise the report starts, so an error any of them raises is known to
  // come from reporting. Node delivers an uncaught throw and a rejection in
  // the async context of the code that raised it.
  const reporting = new AsyncLocalStorage<true>();
  const sameFault = createRepeatLimiter({
    intervalMs: FAULT_INTERVAL_MS,
    limit: RECORDS_PER_FAULT,
  });
  const anyFault = createRepeatLimiter({
    intervalMs: FAULT_INTERVAL_MS,
    limit: RECORDS_PER_INTERVAL,
  });
  let raisedWhileReporting = 0;
  let writeFailures = 0;

  /** Run `report` for `error`, unless reporting or the environment raised it. */
  const handle = (error: unknown, report: () => void) => {
    try {
      if (reporting.getStore()) {
        raisedWhileReporting += 1;
        if (raisedWhileReporting === 1) {
          reporting.run(true, () => {
            warn(
              "Reporting an error raised another; it and any more like it are left out",
              error,
            );
          });
        }
        return;
      }
      const code = writeFailureCode(error);
      if (code) {
        if (BROKEN_STREAM_CODES.has(code)) {
          onBrokenStream?.();
        }
        writeFailures += 1;
        if (writeFailures === 1) {
          reporting.run(true, () => {
            warn(`A write failed with ${code}; later ones are left out`);
          });
        }
        return;
      }
      reporting.run(true, report);
    } catch {
      // An `uncaughtException` listener that throws ends the process, which
      // is worse than losing one report.
    }
  };

  /**
   * Whether the problem `fingerprint` names is to be recorded, or has been
   * enough for now: with how many of it were held back since the last one
   * recorded, or nothing where this one is held back too.
   */
  const admit = (fingerprint: string): { heldBack: number } | undefined => {
    const now = Date.now();
    const same = sameFault(fingerprint, now);
    if (!same.allowed || !anyFault("", now).allowed) {
      return undefined;
    }
    return { heldBack: same.suppressed };
  };

  return { admit, handle };
}
