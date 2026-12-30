import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Each folder's sign-in as `claude auth status` reports it, by folder name;
 * a folder not named here reads as never signed in.
 */
const state = vi.hoisted(() => ({
  /** The folders Claude Code gives no status for. */
  broken: new Set<string>(),
  machineDir: "",
  signIns: new Map<
    string,
    { email: string; orgId: string; orgName: string; plan: string }
  >(),
  signedOut: [] as { id: string; label?: string }[],
}));

vi.mock("node:child_process", () => ({
  execFile: (
    _file: string,
    args: string[],
    options: { env: Record<string, string> },
    callback: (error: unknown, result?: { stdout: string }) => void,
  ) => {
    const folder = path.basename(options.env.CLAUDE_CONFIG_DIR ?? "");
    if (state.broken.has(folder)) {
      callback(new Error("timed out"));
      return;
    }
    const held = state.signIns.get(folder);
    if (args[1] === "logout") {
      state.signIns.delete(folder);
      callback(null, { stdout: "" });
      return;
    }
    if (args.includes("--text")) {
      callback(null, {
        stdout: held ? `Login method: Claude ${held.plan} account\n` : "",
      });
      return;
    }
    const stdout = JSON.stringify(
      held
        ? {
            authMethod: "claude.ai",
            email: held.email,
            loggedIn: true,
            orgId: held.orgId,
            orgName: held.orgName,
          }
        : { authMethod: "none", loggedIn: false },
    );
    // Claude Code exits 1 when signed out, still printing the status.
    callback(
      held ? null : Object.assign(new Error("exit 1"), { code: 1, stdout }),
      {
        stdout,
      },
    );
  },
}));
vi.mock("@/electron-main/lib/actions", () => ({
  recordPersonAction: vi.fn(),
}));
vi.mock("@/electron-main/lib/claude-code-download", () => ({
  currentCopy: () => Promise.resolve("/claude"),
  downloadClaudeCode: vi.fn(),
  installedCopy: () => Promise.resolve("/claude"),
  wantedRelease: () => ({}),
}));
vi.mock("@/electron-main/lib/electron-logger", () => {
  const scoped = { info: vi.fn(), warn: vi.fn() };
  return { createScopedLogger: () => scoped };
});
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => state.machineDir,
}));
vi.mock("@/electron-main/lib/notices", () => ({
  noteSignedOut: (
    _type: string,
    accounts: { id: string; label?: string }[],
  ) => {
    state.signedOut = accounts;
  },
  signedOutAccounts: () => state.signedOut,
}));
vi.mock("@/electron-main/lib/plan-sign-in-page", () => ({
  openPlanSignInPage: vi.fn(),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/windows/foreground", () => ({
  focusAppWindow: vi.fn(),
}));
vi.mock("@instrument-org/ai-gateway/electron", () => ({
  claudeCodeEnvironment: (configDir: string) => ({
    CLAUDE_CONFIG_DIR: configDir,
  }),
  fetchClaudeAccountUsage: vi.fn(),
  startClaudeCodeSignIn: vi.fn(),
  UnusableCodeError: class extends Error {},
}));

const {
  claudeAccountProviderConfigs,
  claudeAccountsRead,
  claudeAccountStatus,
  refreshClaudeAccountStatus,
  signOutOfClaude,
} = await import("./claude-account");
const beforeAnyRead = claudeAccountStatus();

const first = "claude-account";
const second = "claude-account-a";
const third = "claude-account-b";

function folderOf(id: string) {
  return id === first
    ? path.join(state.machineDir, first)
    : path.join(state.machineDir, "claude-accounts", id);
}

async function addFolders(...ids: string[]) {
  await Promise.all(ids.map((id) => mkdir(folderOf(id), { recursive: true })));
}

function signIn(id: string, email: string, orgName = "Personal") {
  state.signIns.set(id, { email, orgId: orgName, orgName, plan: "Max" });
}

async function read() {
  const status = await refreshClaudeAccountStatus({ force: true });
  return status.accounts.map(({ id, kind, label }) => ({ id, kind, label }));
}

beforeEach(async () => {
  state.machineDir = await mkdtemp(path.join(os.tmpdir(), "claude-account-"));
  state.broken.clear();
  state.signIns.clear();
  state.signedOut = [];
  // Forget the last test's readings.
  await refreshClaudeAccountStatus({ force: true });
});

afterEach(async () => {
  await rm(state.machineDir, { force: true, recursive: true });
});

describe("Claude accounts", () => {
  it("never says Claude Code can't run on this computer for not having read it", () => {
    expect(beforeAnyRead).toMatchObject({
      accounts: [],
      canInstall: true,
      kind: "not-installed",
    });
  });

  it("lists each signed-in folder, the first account's first, with a provider config each", async () => {
    await addFolders(first, second);
    signIn(first, "sam@example.com");
    signIn(second, "sam@work.example");
    expect(await read()).toEqual([
      { id: first, kind: "signed-in", label: "sam@example.com" },
      { id: second, kind: "signed-in", label: "sam@work.example" },
    ]);
    expect(
      claudeAccountProviderConfigs().map(({ configDir, displayName, id }) => ({
        configDir,
        displayName,
        id,
      })),
    ).toEqual([
      {
        configDir: folderOf(first),
        displayName: "sam@example.com",
        id: first,
      },
      {
        configDir: folderOf(second),
        displayName: "sam@work.example",
        id: second,
      },
    ]);
  });

  it("names one account's config as the plan, so a lone account reads as before", async () => {
    await addFolders(first);
    signIn(first, "sam@example.com");
    await read();
    expect(claudeAccountProviderConfigs()).toMatchObject([
      { cacheIdentifier: first, displayName: "Claude account", id: first },
    ]);
  });

  it("tells one email apart by its organization, and numbers an exact repeat", async () => {
    await addFolders(first, second, third);
    signIn(first, "sam@example.com", "Personal");
    signIn(second, "sam@example.com", "Acme");
    signIn(third, "sam@example.com", "Acme");
    expect((await read()).map(({ label }) => label)).toEqual([
      "sam@example.com (Personal)",
      "sam@example.com (Acme)",
      "sam@example.com (Acme) (2)",
    ]);
  });

  it("leaves out a folder whose sign-in never finished", async () => {
    await addFolders(first, second);
    signIn(second, "sam@work.example");
    expect(await read()).toEqual([
      { id: second, kind: "signed-in", label: "sam@work.example" },
    ]);
  });

  it("says an account it never read isn't, and one it read once still is", async () => {
    await addFolders(first, second);
    signIn(first, "sam@example.com");
    signIn(second, "sam@work.example");
    state.broken.add(second);
    expect((await read()).map(({ id }) => id)).toEqual([first]);
    expect(claudeAccountsRead()).toBe(false);

    state.broken.clear();
    await read();
    expect(claudeAccountsRead()).toBe(true);

    state.broken.add(second);
    expect((await read()).map(({ id }) => id)).toEqual([first, second]);
    expect(claudeAccountsRead()).toBe(true);
  });

  it("keeps an account signed out without asking, under the name it had", async () => {
    await addFolders(first, second);
    signIn(first, "sam@example.com");
    signIn(second, "sam@work.example");
    await read();
    state.signIns.delete(second);
    expect(await read()).toEqual([
      { id: first, kind: "signed-in", label: "sam@example.com" },
      { id: second, kind: "signed-out", label: "sam@work.example" },
    ]);
    expect(state.signedOut).toEqual([
      { id: second, label: "sam@work.example" },
    ]);
  });

  it("forgets an account signed out of, with its folder, and leaves the others", async () => {
    await addFolders(first, second);
    signIn(first, "sam@example.com");
    signIn(second, "sam@work.example");
    await read();
    const status = await signOutOfClaude(first);
    expect(status.accounts.map(({ id }) => id)).toEqual([second]);
    expect(state.signedOut).toEqual([]);
    await expect(stat(folderOf(first))).rejects.toThrow();
    expect(claudeAccountProviderConfigs().map(({ id }) => id)).toEqual([
      second,
    ]);
  });
});
