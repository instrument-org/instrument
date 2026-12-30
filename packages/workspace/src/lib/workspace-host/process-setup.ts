import { setClaudeCodeSystemProxy } from "@instrument-org/ai-gateway";
import { isExpectedNetworkError } from "@instrument-org/shared";
import {
  fingerprintOfError,
  STACK_FRAME_LIMIT,
} from "@instrument-org/shared/exceptions";
import {
  createFaultGate,
  type FaultGate,
} from "@instrument-org/shared/fault-gate";

import { registerInstalledApps } from "../apps/step-probes";
import { installAISDKWarningLogger } from "../log-ai-sdk-warnings";
import { adoptProgramSearchPath } from "../login-shell-path";
import { trustSystemCertificates } from "../system-certificates";
import {
  createProxyRoutes,
  installProxyDispatcher,
  lastKnownInstalledProxyFor,
} from "../system-proxy";
import { hasReporter, report } from "../reporter";
import { type MainClient } from "./main-contract";

/**
 * Sets up the host process itself before the workspace starts in it, as
 * main sets up its own: the certificates this computer trusts, the AI SDK's
 * warning logger, the proxy dispatcher and Claude Code's proxy (each route
 * asked of main), the finder of installed apps (asked of main), and the
 * PATH programs run with, from main. Its workers are set up by its entry,
 * which knows where their code is (`host-main.ts`).
 */
export async function setUpHostProcess(main: MainClient): Promise<void> {
  // V8 keeps 10 frames by default, which an async call through the
  // workspace uses up before reaching the code that started it.
  Error.stackTraceLimit = STACK_FRAME_LIMIT;
  trustSystemCertificates(console);
  installAISDKWarningLogger();
  // Before anything here fetches. Main reads the system's proxy settings
  // through its default session, which this process has none of.
  installProxyDispatcher({
    routes: createProxyRoutes({
      lookUp: (origin) => main.hostSetup.proxyRoute(origin),
    }),
  });
  // Claude Code reads only the proxy environment variables, so each process
  // of it the model gateway here starts is given the proxy the system names
  // for its API.
  setClaudeCodeSystemProxy(lastKnownInstalledProxyFor);
  registerInstalledApps(
    async (bundleIds) => new Set(await main.hostSetup.installedApps(bundleIds)),
  );
  // Main reads the login shell once per launch; this process takes its PATH,
  // and the answer through the inbox when main has none yet
  // (`hostSetupInbox.programSearchPath`).
  const { loginShellAnswered, programSearchPath } =
    await main.hostSetup.startValues();
  adoptProgramSearchPath({
    answered: loginShellAnswered,
    path: programSearchPath,
  });
}

/** What the handlers of an error nothing caught are installed on: `process`, or a stand-in. */
interface ProcessEvents {
  on(
    event: "uncaughtException" | "unhandledRejection",
    listener: (error: unknown) => void,
  ): unknown;
}

/**
 * Reports an error nothing caught, and a rejection nothing handled, without
 * ending the process, from the host's first line (`run-host.ts`), as main
 * does (`register-crash-diagnostics.ts`): with a listener, Node neither
 * ends the process on an uncaught exception nor turns an unhandled
 * rejection into one. A rejection is routine in an app this size (an
 * aborted fetch, an actor torn down mid-flight), and each one ending the
 * host would end every chat running in it.
 *
 * Each goes to main through the host's reporter (`report`), and to this
 * process's stderr, which main logs, when the reporter throws. One met
 * before main granted its link, when there is no reporter, goes to stderr
 * at once and is reported after (`reportErrorsSoFar`). A network drop is the
 * person's connection rather than a bug, so it is only written to stderr, as
 * main only logs it. The gate main holds its own errors to
 * (`createFaultGate`) holds these too: a problem that repeats is reported a
 * few times a minute, and a failed write (a full disk) is logged once.
 */
export function reportProcessErrors(target: ProcessEvents): void {
  const gate = createFaultGate({
    warn: (...args) => {
      console.warn(...args);
    },
  });
  for (const origin of ["uncaughtException", "unhandledRejection"] as const) {
    target.on(origin, (error) => {
      gate.handle(error, () => {
        reportProcessError(error, origin, gate);
      });
    });
  }
}

/** How many errors met before the reporter was installed are reported after. */
const MOST_ERRORS_SO_FAR = 20;

/** The report of each error met before the reporter was installed, oldest first. */
const errorsSoFar: (() => void)[] = [];

/**
 * Reports the errors nothing caught that this process met before its
 * reporter was installed, called once it is.
 */
export function reportErrorsSoFar(): void {
  for (const reportIt of errorsSoFar.splice(0)) {
    reportIt();
  }
}

function reportProcessError(
  error: unknown,
  origin: "uncaughtException" | "unhandledRejection",
  gate: FaultGate,
): void {
  // A listener that throws ends the process outright, so nothing here may.
  let network = false;
  try {
    network = isExpectedNetworkError(error);
    if (!network && hasReporter()) {
      const admission = gate.admit(fingerprintOfError(error, origin));
      if (!admission) {
        return;
      }
      report(error, {
        handled: false,
        heldBack: admission.heldBack,
        mechanism: origin,
      });
      return;
    }
    if (!network && errorsSoFar.length < MOST_ERRORS_SO_FAR) {
      errorsSoFar.push(() => {
        gate.handle(error, () => {
          reportProcessError(error, origin, gate);
        });
      });
    }
  } catch {
    // The workspace could not take it, so it goes to stderr.
  }
  try {
    process.stderr.write(
      `Workspace host ${process.pid}: ${origin}${network ? " from a network failure" : ""}: ${describeError(error)}\n`,
    );
  } catch {
    // Nowhere left to say it.
  }
}

function describeError(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}
