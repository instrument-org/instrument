import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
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
  /** Who the browser signs in to next. */
  browser: undefined as
    | undefined
    | { email: string; orgId: string; orgName: string; plan: string },
  /** The folders whose sign-in has run out. */
  expired: new Set<string>(),
  /** What a plan's status waits for, once read, before it is answered. */
  held: undefined as Promise<void> | undefined,
  /** The folders whose status waits for that. */
  waiting: new Set<string>(),
  machineDir: "",
  records: {} as object,
  signIns: new Map<
    string,
    { email: string; orgId: string; orgName: string; plan: string }
  >(),
  signedOut: [] as { id: string; label?: string }[],
}));

const usageRead = vi.hoisted(() =>
  vi.fn<(input: { configDir: string }) => Promise<unknown>>(),
);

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
      state.expired.delete(folder);
      callback(null, { stdout: "" });
      return;
    }
    if (args.includes("--text")) {
      const stdout = state.expired.has(folder)
        ? "Login method: Expired\n"
        : held
          ? `Login method: Claude ${held.plan} account\n`
          : "";
      if (state.held) {
        state.waiting.add(folder);
        void state.held.then(() => {
          callback(null, { stdout });
        });
      } else {
        callback(null, { stdout });
      }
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
  const scoped = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { createScopedLogger: () => scoped, logger: scoped };
});
// Who each account was, as its file has it.
vi.mock("@/electron-main/stores/store", () => ({
  defineStore: () => () => ({
    get: () => state.records,
    set: (_key: string, next: object) => {
      state.records = next;
    },
  }),
}));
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
  RESUME_FOLDERS: ["projects", "instrument-sessions"],
  claudeCodeEnvironment: (configDir: string) => ({
    CLAUDE_CONFIG_DIR: configDir,
  }),
  fetchClaudeAccountUsage: usageRead,
  // Claude Code stores the sign-in in the folder it was started in.
  startClaudeCodeSignIn: async ({ configDir }: { configDir: string }) => {
    const folder = path.basename(configDir);
    if (state.browser) {
      const { email } = state.browser;
      state.signIns.set(folder, state.browser);
      state.expired.delete(folder);
      // What it writes of the account beside the credential.
      await mkdir(path.join(configDir, "backups"), { recursive: true });
      await writeFile(path.join(configDir, ".claude.json"), email);
      await writeFile(path.join(configDir, "backups", "1"), email);
    }
    return {
      cancel: vi.fn(),
      completion: Promise.resolve(),
      linkForAnotherDevice: "",
      submitCode: vi.fn(),
      url: "",
    };
  },
  UnusableCodeError: class extends Error {},
}));

const {
  claudeAccountIdentities,
  claudeAccountProviderConfigs,
  claudeAccountsRead,
  claudeAccountStatus,
  claudeAccountUsage,
  refreshClaudeAccountStatus,
  signInToClaude,
  setClaudeAccountName,
  signOutOfClaude,
} = await import("./claude-account");
const { publisher } = await import("@/electron-main/rpc/publisher");
const { claudeAccountRecords, forgetClaudeAccountRecord } =
  await import("@/electron-main/stores/workspace/claude-accounts");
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
  state.browser = undefined;
  state.expired.clear();
  state.held = undefined;
  state.waiting.clear();
  state.signIns.clear();
  state.signedOut = [];
  for (const id of Object.keys(claudeAccountRecords())) {
    forgetClaudeAccountRecord(id);
  }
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

  it("calls an account by its name, and tells its address apart from it", async () => {
    await addFolders(first, second);
    signIn(first, "sam@finchmail.example");
    signIn(second, "sam@harborline.example");
    await read();
    setClaudeAccountName(second, "Work");
    expect(claudeAccountStatus().accounts).toMatchObject([
      { address: "sam@finchmail.example", label: "sam@finchmail.example" },
      { address: "sam@harborline.example", label: "Work", name: "Work" },
    ]);
    expect(
      claudeAccountProviderConfigs().map(({ displayName }) => displayName),
    ).toEqual(["sam@finchmail.example", "Work"]);

    setClaudeAccountName(second, "");
    expect(claudeAccountStatus().accounts[1]).not.toHaveProperty("name");
    expect(claudeAccountStatus().accounts[1]?.label).toBe(
      "sam@harborline.example",
    );
  });

  it("reads a name back at the next launch, with the address of one signed out since", async () => {
    await addFolders(first, second);
    signIn(first, "sam@finchmail.example");
    signIn(second, "sam@harborline.example");
    await read();
    setClaudeAccountName(first, "Personal");
    setClaudeAccountName(second, "Work");
    state.signIns.delete(second);
    await read();
    expect(state.signedOut).toEqual([{ id: second, label: "Work" }]);

    vi.resetModules();
    const relaunched = await import("./claude-account");
    const { accounts } = await relaunched.refreshClaudeAccountStatus({
      force: true,
    });
    expect(accounts).toMatchObject([
      { address: "sam@finchmail.example", label: "Personal" },
      {
        address: "sam@harborline.example",
        kind: "signed-out",
        label: "Work",
      },
    ]);
  });

  it("gives an account's name to no other account signed in to its folder", async () => {
    await addFolders(first);
    signIn(first, "sam@finchmail.example");
    await read();
    setClaudeAccountName(first, "Personal");
    signIn(first, "sam@harborline.example");
    expect(await read()).toEqual([
      { id: first, kind: "signed-in", label: "sam@harborline.example" },
    ]);
  });

  it("forgets the name of an account signed out of", async () => {
    await addFolders(first, second);
    signIn(first, "sam@finchmail.example");
    signIn(second, "sam@harborline.example");
    await read();
    setClaudeAccountName(second, "Work");
    await signOutOfClaude(second);
    await addFolders(second);
    signIn(second, "sam@harborline.example");
    expect(await read()).toContainEqual({
      id: second,
      kind: "signed-in",
      label: "sam@harborline.example",
    });
  });

  it("reads one account's usage at a time, and the next after one that fails", async () => {
    await addFolders(first, second);
    signIn(first, "sam@finchmail.example");
    signIn(second, "sam@harborline.example");
    await read();
    const out: { fail: (error: Error) => void; folder: string }[] = [];
    usageRead.mockImplementation(
      ({ configDir }) =>
        new Promise((_resolve, fail) => {
          out.push({ fail, folder: path.basename(configDir) });
        }),
    );
    const reads = [claudeAccountUsage(first), claudeAccountUsage(second)];
    await vi.waitFor(() => {
      expect(out.map(({ folder }) => folder)).toEqual([first]);
    });
    out[0]?.fail(new Error("no answer"));
    await expect(reads[0]).rejects.toThrow("no answer");
    await vi.waitFor(() => {
      expect(out.map(({ folder }) => folder)).toEqual([first, second]);
    });
    out[1]?.fail(new Error("no answer"));
    await expect(reads[1]).rejects.toThrow("no answer");
  });
});

describe("what is kept of whose an account is", () => {
  it("is gone once the person signs out, whatever read was under way", async () => {
    await addFolders(first, second);
    signIn(first, "sam@finchmail.example");
    signIn(second, "sam@harborline.example");
    await read();
    let answer!: () => void;
    state.held = new Promise((resolve) => {
      answer = resolve;
    });
    const reading = refreshClaudeAccountStatus({ force: true });
    await vi.waitFor(() => expect(state.waiting).toContain(second), {
      interval: 1,
    });
    const signedOut = signOutOfClaude(second);
    await vi.waitFor(() => expect(stat(folderOf(second))).rejects.toThrow(), {
      interval: 1,
    });
    // Whatever follows the folder's removal comes before the read's answer.
    await new Promise((settle) => setImmediate(settle));
    state.held = undefined;
    answer();
    await Promise.all([reading, signedOut]);
    expect(Object.keys(claudeAccountRecords())).toEqual([first]);
  });
});

describe("signing in to Claude", () => {
  const personal = "sam@finchmail.example";
  const work = "sam@harborline.example";

  /** Personal signed out without asking, and work signed in, as read last. */
  async function withPersonalSignedOut() {
    await addFolders(first, second);
    signIn(first, personal);
    signIn(second, work, "Harborline");
    await read();
    state.expired.add(first);
    await read();
  }

  function browserIsOn(email: string, orgName = "Personal") {
    state.browser = { email, orgId: orgName, orgName, plan: "Max" };
  }

  const kept = {
    "instrument-sessions/slot.json": "resume record",
    "projects/chat.jsonl": "transcript",
    "settings.json": "settings",
  };

  /** What a used account's folder has beside its sign-in. */
  async function useFolder(dir: string) {
    for (const [name, content] of Object.entries(kept)) {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), content);
    }
  }

  async function filesIn(dir: string) {
    const entries = await readdir(dir, {
      recursive: true,
      withFileTypes: true,
    });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name));
    return Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [
          path.relative(dir, file).split(path.sep).join("/"),
          await readFile(file, "utf8"),
        ]),
      ),
    ) as Record<string, string>;
  }

  const list = () =>
    claudeAccountStatus().accounts.map(({ id, kind, label }) => ({
      id,
      kind,
      label,
    }));
  const signedOutBeside = [
    { id: first, kind: "signed-out", label: personal },
    { id: second, kind: "signed-in", label: work },
  ];
  const bothSignedIn = [
    { id: first, kind: "signed-in", label: personal },
    { id: second, kind: "signed-in", label: work },
  ];

  it("leaves an account signed out when the browser comes back as another, and never gives its chats the other's sign-in", async () => {
    await withPersonalSignedOut();
    browserIsOn(work, "Harborline");
    const { account, wrongAccount } = await signInToClaude({
      accountId: first,
    });
    expect(account).toBeUndefined();
    expect(wrongAccount).toEqual({
      asked: personal,
      kind: "different-account",
      signedIn: work,
    });
    expect(list()).toEqual(signedOutBeside);
    expect(claudeAccountProviderConfigs().map(({ id }) => id)).toEqual([
      second,
    ]);
    // Nothing of the other account is left in the folder.
    expect(state.signIns.has(first)).toBe(false);

    browserIsOn(personal);
    const again = await signInToClaude({ accountId: first });
    expect(again).toMatchObject({ account: { id: first, kind: "signed-in" } });
    expect(again.wrongAccount).toBeUndefined();
    expect(list()).toEqual(bothSignedIn);
  });

  it("says whose each account is, one signed out included", async () => {
    await withPersonalSignedOut();
    expect(claudeAccountIdentities()).toEqual({
      [first]: { email: personal, orgId: "Personal" },
      [second]: { email: work, orgId: "Harborline" },
    });
  });

  it("keeps an account's transcripts and settings through a sign-in, and nothing of another's", async () => {
    await withPersonalSignedOut();
    await useFolder(folderOf(first));
    browserIsOn(work, "Harborline");
    await signInToClaude({ accountId: first });
    expect(await filesIn(folderOf(first))).toEqual(kept);

    browserIsOn(personal);
    await signInToClaude({ accountId: first });
    expect(await filesIn(folderOf(first))).toEqual({
      ...kept,
      ".claude.json": personal,
      "backups/1": personal,
    });
  });

  it("keeps the other's sign-in from an account the app quit before settling", async () => {
    await withPersonalSignedOut();
    signIn(first, work, "Harborline");
    state.expired.delete(first);
    expect(await read()).toEqual(signedOutBeside);
  });

  it("tells one address in two organizations apart", async () => {
    await addFolders(first);
    signIn(first, personal, "Personal");
    await read();
    state.expired.add(first);
    await read();
    browserIsOn(personal, "Harborline");
    const { wrongAccount } = await signInToClaude({ accountId: first });
    expect(wrongAccount).toEqual({
      asked: `${personal} (Personal)`,
      kind: "different-account",
      signedIn: `${personal} (Harborline)`,
    });
  });

  it("takes whoever comes back where nothing says whose the account was", async () => {
    await addFolders(first);
    state.signedOut = [{ id: first }];
    await read();
    browserIsOn(work, "Harborline");
    await expect(signInToClaude({ accountId: first })).resolves.toMatchObject({
      account: { id: first, kind: "signed-in", label: work },
    });
  });

  it("does not list an account twice, and removes the folder it was added in", async () => {
    await addFolders(first, second);
    signIn(first, personal);
    signIn(second, work, "Harborline");
    browserIsOn(work, "Harborline");
    const { account, wrongAccount } = await signInToClaude({ another: true });
    expect(account).toBeUndefined();
    expect(wrongAccount).toEqual({ account: work, kind: "already-added" });
    expect(list()).toEqual(bothSignedIn);
    await expect(
      readdir(path.join(state.machineDir, "claude-accounts")),
    ).resolves.toEqual([second]);
  });

  it.each([
    ["adding an account", { another: true }],
    ["signing in with none named", {}],
  ])(
    "brings back an account signed out here on %s, under the id its chats name",
    async (_how, how) => {
      await addFolders(first);
      signIn(first, personal);
      await read();
      state.expired.add(first);
      await read();
      await useFolder(folderOf(first));
      browserIsOn(personal);
      const { account, wrongAccount } = await signInToClaude(how);
      expect(wrongAccount).toBeUndefined();
      expect(account).toMatchObject({ id: first, kind: "signed-in" });
      const [config, ...others] = claudeAccountProviderConfigs();
      expect(others).toEqual([]);
      expect(config?.id).toBe(first);
      // Its sign-in stays in the folder it was made in.
      expect(state.signIns.has(path.basename(config?.configDir ?? ""))).toBe(
        true,
      );
      await expect(stat(folderOf(first))).rejects.toThrow();
      expect(await filesIn(config?.configDir ?? "")).toMatchObject(kept);

      await signOutOfClaude(first);
      expect(list()).toEqual([]);
      expect(state.signIns.size).toBe(0);
    },
  );

  it("adds an account that is new beside the others", async () => {
    await withPersonalSignedOut();
    browserIsOn("sam@third.example", "Third");
    const { account } = await signInToClaude({ another: true });
    expect(account?.label).toBe("sam@third.example");
    expect(list()).toEqual([
      ...signedOutBeside,
      { id: account?.id, kind: "signed-in", label: "sam@third.example" },
    ]);
  });

  it("says whose a new account is by the time it is announced", async () => {
    await withPersonalSignedOut();
    browserIsOn("sam@third.example", "Third");
    let announced: ReturnType<typeof claudeAccountIdentities> = {};
    vi.mocked(publisher.publish).mockImplementation(() => {
      announced = claudeAccountIdentities();
    });
    const { account } = await signInToClaude({ another: true });
    await read();
    vi.mocked(publisher.publish).mockReset();
    expect(announced[account?.id ?? ""]).toEqual({
      email: "sam@third.example",
      orgId: "Third",
    });
  });
});
