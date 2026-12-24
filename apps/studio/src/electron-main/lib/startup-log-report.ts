import { getAnonymousPlatformApiHeaders } from "@/electron-main/platform-api/anonymous-headers";
import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { type ReportInput, ReportInputSchema } from "@/shared/problem-reports";
import { APP_NAME } from "@instrument-org/shared";
import { app, session } from "electron";
import { createHash } from "node:crypto";
import os from "node:os";

import { createReportRedactor } from "./report-redaction";
import { type PastLaunch, STARTUP_NOTES, stageOf } from "./startup-history";

/**
 * The startup log as a report: what the recovery window shows, sends and
 * saves, and what Help offers after one launch that didn't open. It is made
 * from the stage log alone and sent signed out, so neither reads a store or
 * the keychain.
 */

/** The session the recovery window and its report use, kept in memory. */
export const RECOVERY_PARTITION = "recovery";

const SYSTEM_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

/** How long a launch's line is kept to: a thrown message has no set length. */
const MAX_LINE = 2000;

/**
 * The launches' steps as the report carries them, the home folder, the login
 * and this computer's name taken out as in any report.
 */
export function startupLogText(launches: readonly PastLaunch[]): string {
  let login: string | undefined;
  try {
    login = os.userInfo().username;
  } catch {
    // No user record for this process's uid, as in some containers.
  }
  const redactor = createReportRedactor({
    computers: [os.hostname()],
    home: os.homedir(),
    login,
  });
  // oxlint-disable-next-line studio/display-locale -- the team reads the log, one format from every computer
  const time = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    second: "2-digit",
  });
  // oxlint-disable-next-line studio/display-locale -- the team reads the log, one format from every computer
  const day = new Intl.DateTimeFormat("en-CA", { dateStyle: "short" });
  return redactor.log(
    [
      `${APP_NAME} ${app.getVersion()} · ${SYSTEM_NAMES[process.platform] ?? process.platform} ${process.getSystemVersion()} · ${process.arch}`,
      ...launches.map((launch) =>
        [
          `Launch on ${day.format(Date.parse(launch.startedAt))}`,
          // The version is on the first line, and is the same for them all.
          ...launch.lines
            .filter(({ text }) => !text.startsWith(STARTUP_NOTES.version))
            .map(
              ({ at, text }) =>
                `${time.format(Date.parse(at))}  ${text.slice(0, MAX_LINE)}`,
            ),
        ].join("\n"),
      ),
    ].join("\n\n"),
  );
}

export const STARTUP_REPORT_TITLE = `${APP_NAME} didn't open`;

/** One problem for every launch that stops at the same stage. */
export function startupFingerprint(launch: PastLaunch | undefined): string {
  const signature = `startup:${(launch && stageOf(launch)) ?? "unknown"}`;
  return `crash:${createHash("sha256").update(signature).digest("hex").slice(0, 16)}`;
}

/** The failures sending a log comes to, each said its own way. */
export type SendOutcome = "offline" | "refused" | "sent" | "too-many";

/** Sends the log, signed out, with `details` exactly as the window showed it. */
export async function sendStartupLog({
  details,
  email,
  launch,
}: {
  details: string;
  email: string;
  /** The launch the report is about, whose last stage groups it. */
  launch: PastLaunch | undefined;
}): Promise<SendOutcome> {
  const report = ReportInputSchema.parse({
    automatic: false,
    details,
    fingerprint: startupFingerprint(launch),
    kind: "crash",
    reply_to: email || undefined,
    surface: "recovery-window",
    title: STARTUP_REPORT_TITLE,
  } satisfies ReportInput);
  let response: Response;
  try {
    response = await session
      .fromPartition(RECOVERY_PARTITION)
      .fetch(new URL("/reports", platformApiBaseUrl()).href, {
        body: JSON.stringify(report),
        credentials: "omit",
        headers: {
          ...getAnonymousPlatformApiHeaders(),
          "content-type": "application/json",
        },
        method: "POST",
      });
  } catch {
    return "offline";
  }
  if (response.ok) {
    return "sent";
  }
  return response.status === 429 ? "too-many" : "refused";
}

/** Whether an address can go as the report's `reply_to`; none is fine. */
export function isEmailOrNothing(text: string): boolean {
  return ReportInputSchema.shape.reply_to.safeParse(text || undefined).success;
}
