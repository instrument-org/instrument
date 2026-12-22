import { setClaudeCodeSystemProxy } from "@instrument-org/ai-gateway";
import { isExpectedNetworkError } from "@instrument-org/shared";
import { STACK_FRAME_LIMIT } from "@instrument-org/shared/exceptions";
import tls from "node:tls";

import { registerInstalledApps } from "../apps/step-probes";
import { setHtmlToMarkdownWorkerFactory } from "../html-to-markdown/convert";
import createHtmlToMarkdownWorker from "../html-to-markdown/worker?nodeWorker";
import { setPictureWorkerFactory } from "../pictures/run-job";
import createPictureWorker from "../pictures/worker?nodeWorker";
import { installAISDKWarningLogger } from "../log-ai-sdk-warnings";
import { adoptProgramSearchPath } from "../login-shell-path";
import {
  createProxyRoutes,
  installProxyDispatcher,
  lastKnownInstalledProxyFor,
} from "../system-proxy";
import { installWatcherWorker } from "../watcher-worker/install";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { type MainClient } from "./main-contract";

/**
 * Sets up the host process itself before the workspace starts in it, as
 * main sets up its own: the certificates this computer trusts, the AI SDK's
 * warning logger, the proxy dispatcher and Claude Code's proxy (each route
 * asked of main), the html-to-markdown, picture and watcher workers, the
 * finder of installed apps (asked of main), and the PATH programs run with,
 * from main.
 */
export async function setUpHostProcess(main: MainClient): Promise<void> {
  // V8 keeps 10 frames by default, which an async call through the
  // workspace uses up before reaching the code that started it.
  Error.stackTraceLimit = STACK_FRAME_LIMIT;
  trustSystemCertificates();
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
  // Pages web_fetch reads turn into Markdown in a thread, under a time limit.
  setHtmlToMarkdownWorkerFactory(createHtmlToMarkdownWorker);
  // Pictures are encoded, joined and drawn in a thread of their own.
  setPictureWorkerFactory(createPictureWorker);
  // Folder watchers open and close in a thread of their own, where a slow
  // close holds no chat.
  installWatcherWorker();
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
 * ending the process, from the host's first line (`host-main.ts`), as main
 * does (`register-crash-diagnostics.ts`): with a listener, Node neither
 * ends the process on an uncaught exception nor turns an unhandled
 * rejection into one. A rejection is routine in an app this size (an
 * aborted fetch, an actor torn down mid-flight), and each one ending the
 * host would end every chat running in it.
 *
 * Each goes to main through the workspace's `captureException` once the
 * workspace has its config, and to this process's stderr, which main logs,
 * before then or when `captureException` throws. A network drop is the
 * person's connection rather than a bug, so it is only written to stderr, as
 * main only logs it.
 */
export function reportProcessErrors(target: ProcessEvents): void {
  for (const origin of ["uncaughtException", "unhandledRejection"] as const) {
    target.on(origin, (error) => {
      reportProcessError(error, origin);
    });
  }
}

function reportProcessError(
  error: unknown,
  origin: "uncaughtException" | "unhandledRejection",
): void {
  // A listener that throws ends the process outright, so nothing here may.
  let network = false;
  try {
    network = isExpectedNetworkError(error);
    if (!network && hasWorkspaceConfig()) {
      getWorkspaceConfig().captureException(error, {
        handled: false,
        mechanism: origin,
      });
      return;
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

/**
 * Adds the certificates this computer trusts to the ones Node trusts, as
 * main does (`system-certificates.ts`), so a model request or a page
 * web_fetch reads gets through a company network that inspects TLS with its
 * own root. Node otherwise trusts only its bundled list.
 */
function trustSystemCertificates(): void {
  try {
    const bundled = tls.getCACertificates("default");
    const system = tls.getCACertificates("system");
    tls.setDefaultCACertificates([...new Set([...bundled, ...system])]);
    console.info(
      `Trusting ${system.length} certificates from the system store`,
    );
  } catch (error) {
    console.warn("Couldn't read the system's certificates", error);
  }
}
