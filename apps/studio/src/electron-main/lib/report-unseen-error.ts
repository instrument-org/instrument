import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { type CaptureContext } from "@instrument-org/shared";

import {
  buildMainExceptionEvent,
  recordExceptionEvent,
} from "./capture-server-exception";
import { createScopedLogger } from "./electron-logger";
import {
  describeProblem,
  reportAccounts,
  reportTitleAsSent,
  sendReport,
} from "./problem-reports";

const log = createScopedLogger("ReportUnseenError");

/**
 * Captures an error the person has no sign of, and sends it at once when they
 * have error reports sent automatically. Nobody would write in about it, so a
 * capture alone would reach the team only by chance, beside another report.
 */
export async function reportUnseenError(
  error: Error,
  surface: string,
  context?: CaptureContext,
) {
  const event = buildMainExceptionEvent(error, context);
  recordExceptionEvent(event);
  if (!getMachinePreferences().get("sendErrorReportsAutomatically")) {
    return;
  }
  try {
    const { accounts, people, unknownAccount } = await reportAccounts();
    if (unknownAccount) {
      // The report could still name the account.
      log.info("Not sending an error while the account is unknown");
      return;
    }
    await sendReport({
      ...(await describeProblem({ accounts, lead: event, people, surface })),
      automatic: true,
      fingerprint: `error:${event.fingerprint}`,
      kind: "error",
      surface,
      title: await reportTitleAsSent(error.message),
    });
  } catch (sendError) {
    log.warn(
      new Error("Could not send a report automatically", { cause: sendError }),
    );
  }
}
