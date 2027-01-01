import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { ListedUsageSchema } from "../records/device-connections-file";
import { workspaceMachineDir } from "../workspace-machine-dir";
import { type ModelAccess } from "./model-access";

/** How long a reading stands: each one starts a Claude Code process. */
const CLAUDE_USAGE_STANDS_MS = 5 * 60_000;

/** How long one stands for an account that is not the one replying, which only its use elsewhere moves. */
const IDLE_ACCOUNT_STANDS_MS = 60 * 60_000;

export type ClaudeUsageReading = z.output<typeof ListedUsageSchema>;

/** Claude Code's name for a limit, as a reply reports it, to the window's label. */
const WINDOW_OF_LIMIT: Partial<Record<string, string>> = {
  five_hour: "5-hour",
  seven_day: "Weekly",
};

const ReadingsSchema = z.record(
  z.string(),
  ListedUsageSchema.optional().catch(undefined),
);

type ClaudeAccess = Pick<
  ModelAccess,
  "allAIProviderConfigs" | "claudeAccount" | "getAIProviderConfigs"
>;

/** Where the readings are kept between runs. */
function usageFile(): string {
  return path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.claudeUsage,
  );
}

/**
 * How much of each Claude account's plan is used, as this computer last read
 * it: the one reading behind the model picker, Settings, the account check
 * and what the other devices are told (`device-connections.ts`). Kept in
 * memory and, like the sign-ins it is of, in the workspace's machine folder,
 * never read back from the synced one.
 */
let readings: Partial<Record<string, ClaudeUsageReading>> = {};
/** The reads under way, by account, which whoever asks meanwhile shares. */
const reading = new Map<string, Promise<ClaudeUsageReading | undefined>>();
/** When each account was last read, or a read of it last failed. */
const triedAt = new Map<string, number>();
let readsAfterReplies = false;

/** Reads the usage kept from earlier runs, before anything asks for it. */
export async function loadClaudeUsage(): Promise<void> {
  readings = {};
  reading.clear();
  triedAt.clear();
  readsAfterReplies = false;
  const kept = await readJsonRecord(usageFile());
  const parsed =
    kept.kind === "read"
      ? ReadingsSchema.safeParse(kept.record.accounts)
      : null;
  readings = parsed?.success ? parsed.data : {};
}

/** An account's usage as last read, however long ago. */
export function claudeUsageReading(
  accountId: string,
): ClaudeUsageReading | undefined {
  return readings[accountId];
}

/** Whether a reading still says how things are: young enough, with no window started over since. */
export function claudeUsageStands(
  { readAt, windows }: ClaudeUsageReading,
  { forMs = CLAUDE_USAGE_STANDS_MS, now = Date.now() } = {},
): boolean {
  return (
    now - Date.parse(readAt) < forMs &&
    !windows.some(({ resetsAt }) => resetsAt && Date.parse(resetsAt) <= now)
  );
}

/**
 * An account's usage read from Claude Code now, and kept for everything that
 * shows it. None where it is not signed in; a read that fails throws, and
 * the last one stays.
 */
export function readClaudeUsage(
  access: ClaudeAccess,
  accountId: string,
): Promise<ClaudeUsageReading | undefined> {
  const underWay = reading.get(accountId);
  if (underWay) {
    return underWay;
  }
  const read = (async () => {
    try {
      const usage = await access.claudeAccount?.usage(accountId);
      if (!usage) {
        return undefined;
      }
      const next: ClaudeUsageReading = {
        readAt: new Date().toISOString(),
        windows: usage.windows.map(({ label, resetsAt, used }) => ({
          label,
          ...(resetsAt ? { resetsAt } : {}),
          used,
        })),
      };
      keep({ ...readings, [accountId]: next });
      return next;
    } finally {
      triedAt.set(accountId, Date.now());
      reading.delete(accountId);
    }
  })();
  reading.set(accountId, read);
  return read;
}

/**
 * A reply on a Claude account ended: the limit it reported is taken into the
 * account's reading, so a chat's warning and the picker say the same, and
 * once another device shows the readings (`startClaudeUsageReads`) the
 * accounts whose reading no longer stands are read again.
 */
export function noteClaudeReply(
  access: ClaudeAccess,
  accountId: string,
  reported:
    | { limit: string; percentUsed: number; resetsAt: number }
    | undefined,
): void {
  const kept = readings[accountId];
  const label = reported && WINDOW_OF_LIMIT[reported.limit];
  if (kept && reported && label) {
    const window = {
      label,
      resetsAt: new Date(reported.resetsAt * 1000).toISOString(),
      used: reported.percentUsed,
    };
    const at = kept.windows.findIndex((each) => each.label === label);
    keep({
      ...readings,
      [accountId]: {
        ...kept,
        windows:
          at === -1 ? [...kept.windows, window] : kept.windows.with(at, window),
      },
    });
  }
  if (readsAfterReplies) {
    readWhereStale(access, accountId);
  }
}

/**
 * Keeps the readings current for the other devices that show them, from when
 * one uses the workspace: every signed-in account now, then after replies
 * (`noteClaudeReply`), so nothing is read while nobody works here. The
 * account that replied is read again after five minutes, the others after an
 * hour.
 */
export function startClaudeUsageReads(access: ClaudeAccess): void {
  readsAfterReplies = true;
  readWhereStale(access, undefined);
}

function readWhereStale(access: ClaudeAccess, replied: string | undefined) {
  const now = Date.now();
  for (const id of claudeAccountIds(access.getAIProviderConfigs())) {
    const forMs =
      id === replied ? CLAUDE_USAGE_STANDS_MS : IDLE_ACCOUNT_STANDS_MS;
    const kept = readings[id];
    const tried = triedAt.get(id);
    if (
      (kept && claudeUsageStands(kept, { forMs, now })) ||
      // One that fails, or whose window has just started over, waits as long as one that stands.
      (tried !== undefined && now - tried < CLAUDE_USAGE_STANDS_MS)
    ) {
      continue;
    }
    readClaudeUsage(access, id).catch((error: unknown) => {
      console.warn("Couldn't read a Claude account's usage", error);
    });
  }
}

/**
 * Forgets the usage of an account no longer signed in here: its id goes to
 * whoever signs in to it next. Waits until every account's sign-in is read,
 * before which one with no connection may be signed in all the same.
 */
export function forgetSignedOutUsage(access: ClaudeAccess): void {
  if (access.claudeAccount?.isRead() !== true) {
    return;
  }
  const signedIn = new Set(
    claudeAccountIds(
      access.allAIProviderConfigs?.() ?? access.getAIProviderConfigs(),
    ),
  );
  const kept = Object.entries(readings).filter(([id]) => signedIn.has(id));
  if (kept.length < Object.keys(readings).length) {
    keep(Object.fromEntries(kept));
  }
}

function claudeAccountIds(
  configs: ReturnType<ModelAccess["getAIProviderConfigs"]>,
): string[] {
  return configs.flatMap(({ id, type }) =>
    type === "claude-account" ? [id] : [],
  );
}

function keep(next: typeof readings) {
  readings = next;
  publisher.publish("claudeUsage.changed", null);
  updateJsonRecord(usageFile(), () => ({ accounts: next })).catch(
    (error: unknown) => {
      console.error("Couldn't keep the Claude accounts' usage", error);
    },
  );
}
