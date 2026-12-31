import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

const ClaudeAccountRecordSchema = z.object({
  email: z.string().optional().catch(undefined),
  /**
   * The folder its sign-in is in, when that is not the one named for the
   * account: signing in to add an account brought this one back, and Claude
   * Code's sign-ins can't be moved from the folder they were made in.
   */
  folder: z.string().optional().catch(undefined),
  /** What the person calls it, where they named it. */
  name: z.string().optional().catch(undefined),
  orgId: z.string().optional().catch(undefined),
  orgName: z.string().optional().catch(undefined),
});

export type ClaudeAccountRecord = z.output<typeof ClaudeAccountRecordSchema>;

const ClaudeAccountsStoreSchema = z.object({
  accounts: z.record(z.string(), ClaudeAccountRecordSchema).catch({}),
});

/**
 * Who each Claude account here was when it was last signed in, by its id,
 * which Claude Code no longer says once a sign-in has run out.
 */
const getStore = defineStore(() => ({
  cwd: workspaceMachineDir(),
  name: "claude-accounts",
  schema: ClaudeAccountsStoreSchema,
}));

export function claudeAccountRecords(): Record<string, ClaudeAccountRecord> {
  return getStore().get("accounts");
}

/** Changes what is kept of an account, writing nothing when it is the same. */
export function updateClaudeAccountRecord(
  id: string,
  change: ClaudeAccountRecord,
): void {
  const accounts = claudeAccountRecords();
  const next = { ...accounts[id], ...change };
  const isSame =
    accounts[id] !== undefined &&
    (["email", "folder", "name", "orgId", "orgName"] as const).every(
      (key) => accounts[id]?.[key] === next[key],
    );
  if (!isSame) {
    getStore().set("accounts", { ...accounts, [id]: next });
  }
}

export function forgetClaudeAccountRecord(id: string): void {
  const { [id]: forgotten, ...accounts } = claudeAccountRecords();
  if (forgotten !== undefined) {
    getStore().set("accounts", accounts);
  }
}
