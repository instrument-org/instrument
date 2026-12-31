import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { env, gpu, host, prefs, sandbox, userData } = vi.hoisted(() => ({
  env: { isPackaged: true, version: "2.0.0-beta.58" },
  host: { held: false, stoppedAt: undefined as string | undefined },
  gpu: { fallbackAt: undefined as string | undefined },
  sandbox: { browser: false, off: undefined as string | undefined },
  prefs: {
    countActiveUsers: true,
    releaseChannel: undefined as string | undefined,
    runAnyway: false,
  },
  userData: { dir: "" },
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => userData.dir,
    getVersion: () => env.version,
    get isPackaged() {
      return env.isPackaged;
    },
    on: vi.fn(),
  },
}));
// The real check probes this computer's sandbox, which differs by machine.
// Once the host process stopped for good, no workspace answers it.
vi.mock("./workspace-host-client", () => {
  class WorkspaceNotStartedError extends Error {}
  return {
    hostClientNow: () => ({
      internal: {
        settings: {
          sandboxOff: (
            _input: undefined,
            options?: { signal?: AbortSignal },
          ) =>
            host.held
              ? // A run whose thread is held answers nothing until the call is let go.
                new Promise((_resolve, reject) => {
                  options?.signal?.addEventListener("abort", () => {
                    reject(new Error("The call was let go"));
                  });
                })
              : host.stoppedAt === undefined
                ? Promise.resolve(sandbox.off)
                : Promise.reject(new WorkspaceNotStartedError()),
        },
      },
    }),
    isWorkspaceNotStarted: (error: unknown) =>
      error instanceof WorkspaceNotStartedError,
    WorkspaceNotStartedError,
  };
});
vi.mock("./gpu-drawing", () => ({ gpuFallbackAt: () => gpu.fallbackAt }));
vi.mock("./workspace-host", () => ({
  workspaceProcessStoppedAt: () => host.stoppedAt,
}));
vi.mock("./relaunch", () => ({ canRelaunch: () => true }));
vi.mock("./chromium-sandbox", () => ({
  chromiumSandboxOff: () => sandbox.browser,
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({
    get: (key: string) =>
      key === "runProgramsWithoutSandbox"
        ? prefs.runAnyway
        : key === "countActiveUsers"
          ? prefs.countActiveUsers
          : prefs.releaseChannel,
  }),
}));
vi.mock("@/electron-main/platform-api/headers", () => ({
  getPlatformApiHeaders: () => ({ "x-client-version": env.version }),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const notice = (overrides: Record<string, unknown> = {}) => ({
  body: "This is the first notice.",
  id: "2026-10-hello-beta",
  kind: "announcement",
  publishedAt: "2026-10-10T00:00:00.000Z",
  severity: "info",
  title: "Hello from the notices feed",
  ...overrides,
});

const fetchMock = vi.fn<typeof fetch>();

/** A fresh copy of the module, so its once-per-launch toast starts unspent. */
async function load() {
  vi.resetModules();
  return import("./notices");
}

/** The address of the nth request, whatever form fetch was handed it in. */
function requestedUrl(n = 0): URL {
  const input = fetchMock.mock.calls[n]?.[0];
  return new URL(input instanceof Request ? input.url : (input ?? ""));
}

function answer(notices: unknown[], { etag = '"a"', pollAfter = 21600 } = {}) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ notices, pollAfter }), {
      headers: { etag },
      status: 200,
    }),
  );
}

describe("notices", () => {
  // The first import transforms the module, which under a full related run
  // took the first case past its timeout; done here once, each case's own
  // `load` only evaluates it again.
  beforeAll(async () => {
    await load();
  }, 30_000);

  beforeEach(() => {
    userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), "notices-"));
    env.isPackaged = true;
    env.version = "2.0.0-beta.58";
    prefs.releaseChannel = undefined;
    prefs.countActiveUsers = true;
    prefs.runAnyway = false;
    sandbox.off = undefined;
    sandbox.browser = false;
    gpu.fallbackAt = undefined;
    host.stoppedAt = undefined;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MAIN_VITE_APP_API_BASE_URL", "https://api.example");
    return () => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      fs.rmSync(userData.dir, { force: true, recursive: true });
    };
  });

  it("asks for this build's notices and names its channel from the version", async () => {
    const notices = await load();
    answer([notice()]);

    await notices.fetchNotices();

    const url = requestedUrl();
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      arch: process.arch,
      channel: "beta",
      platform: process.platform,
      version: "2.0.0-beta.58",
    });
    expect(await notices.listNotices()).toMatchObject([
      { id: "2026-10-hello-beta", seen: false },
    ]);
  });

  describe("counting copies in use", () => {
    const usage = (n: number) => {
      const params = Object.fromEntries(requestedUrl(n).searchParams);
      for (const name of ["arch", "channel", "platform", "version"]) {
        delete params[name];
      }
      return params;
    };
    const at = (iso: string) =>
      vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });
    const thisMonth = new Date().toISOString().slice(0, 7);
    const thisWeek = (() => {
      const date = new Date(
        `${new Date().toISOString().slice(0, 10)}T00:00:00Z`,
      );
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      return date.toISOString().slice(0, 10);
    })();

    afterEach(() => {
      vi.useRealTimers();
    });

    it("flags a new copy's first check, and nothing else that day", async () => {
      const notices = await load();
      at("2026-12-02T09:00:00Z");
      answer([]);
      await notices.fetchNotices();
      at("2026-12-02T23:00:00Z");
      answer([]);
      await notices.fetchNotices();

      expect(usage(0)).toEqual({
        daily: "1",
        installed: thisMonth,
        installed_week: thisWeek,
        monthly: "1",
        new: "1",
        weekly: "1",
      });
      expect(usage(1)).toEqual({});
    });

    it.each(["/tmp/test-copy", "1"])(
      "labels a test copy (INSTRUMENT_TEST_COPY=%s) without usage flags",
      async (value) => {
        vi.stubEnv("INSTRUMENT_TEST_COPY", value);
        const notices = await load();
        answer([notice()]);
        await notices.fetchNotices();

        expect(usage(0)).toEqual({ test_source: "test" });
        expect(await notices.listNotices()).toHaveLength(1);
      },
    );

    it("labels a production build run from a checkout without usage flags", async () => {
      env.isPackaged = false;
      const notices = await load();
      answer([]);
      await notices.fetchNotices();

      expect(usage(0)).toEqual({ test_source: "dev" });
    });

    it.each([
      ["the next day, same week", "2026-12-02", "2026-12-03", {}],
      ["a new week", "2026-12-02", "2026-12-07", { weekly: "1" }],
      ["a new month mid-week", "2026-11-30", "2026-12-02", { monthly: "1" }],
    ])("flags %s", async (_label, before, after, flags) => {
      const notices = await load();
      at(`${before}T09:00:00Z`);
      answer([]);
      await notices.fetchNotices();
      at(`${after}T09:00:00Z`);
      answer([]);
      await notices.fetchNotices();

      expect(usage(1)).toEqual({
        daily: "1",
        installed: thisMonth,
        installed_week: thisWeek,
        ...flags,
      });
    });

    it.each([
      [
        "the day itself on install day",
        "2026-12-16",
        {
          installed: "2026-12",
          installed_day: "2026-12-16",
          installed_week: "2026-12-14",
        },
      ],
      [
        "the day itself on day 29",
        "2027-01-14",
        {
          installed: "2026-12",
          installed_day: "2026-12-16",
          installed_week: "2026-12-14",
        },
      ],
      [
        "only the week and month from day 30",
        "2027-01-15",
        { installed: "2026-12", installed_week: "2026-12-14" },
      ],
      [
        "no day for a data folder dated after today",
        "2026-12-15",
        { installed: "2026-12", installed_week: "2026-12-14" },
      ],
    ])("sends %s", async (_label, today, sent) => {
      const stat = fs.statSync;
      // statSync's overloads can't be matched by a stand-in, and the code
      // reads only birthtimeMs from the data folder's stats.
      vi.spyOn(fs, "statSync").mockImplementation(((
        ...args: Parameters<typeof fs.statSync>
      ) =>
        args[0] === userData.dir
          ? { birthtimeMs: Date.parse("2026-12-16T15:00:00Z") }
          : stat(...args)) as typeof fs.statSync);
      const notices = await load();
      at(`${today}T09:00:00Z`);
      answer([]);
      await notices.fetchNotices();

      const installedParams = Object.fromEntries(
        Object.entries(usage(0)).filter(([name]) =>
          name.startsWith("installed"),
        ),
      );
      expect(installedParams).toEqual(sent);
    });

    it("counts an update from an older build as returning, not new", async () => {
      const notices = await load();
      answer([]);
      await notices.fetchNotices();
      const { getNoticesStore } =
        await import("@/electron-main/stores/machine/notices");
      getNoticesStore().delete("countedDay");
      answer([]);
      await notices.fetchNotices();

      expect(usage(1)).not.toHaveProperty("new");
      expect(usage(1)).toMatchObject({ daily: "1" });
    });

    it("leaves the flags out while switched off, and counts the next day once back on", async () => {
      prefs.countActiveUsers = false;
      const notices = await load();
      at("2026-12-02T09:00:00Z");
      answer([]);
      await notices.fetchNotices();
      prefs.countActiveUsers = true;
      at("2026-12-03T09:00:00Z");
      answer([]);
      await notices.fetchNotices();

      expect(usage(0)).toEqual({});
      expect(usage(1)).toMatchObject({ daily: "1", monthly: "1", weekly: "1" });
    });

    it("flags the day again after a check that failed", async () => {
      const notices = await load();
      fetchMock.mockRejectedValueOnce(new Error("offline"));
      await notices.fetchNotices();
      answer([]);
      await notices.fetchNotices();

      expect(usage(1)).toMatchObject({ daily: "1", new: "1" });
    });
  });

  it("names the channel set on this Mac over the version's", async () => {
    prefs.releaseChannel = "alpha";
    const notices = await load();
    answer([]);

    await notices.fetchNotices();

    expect(requestedUrl().searchParams.get("channel")).toBe("alpha");
  });

  it("sends the last ETag back and keeps what it has on a 304", async () => {
    const notices = await load();
    answer([notice()], { etag: '"v1"' });
    await notices.fetchNotices();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 }));

    await notices.fetchNotices();

    const headers = fetchMock.mock.calls[1]?.[1]?.headers;
    expect(headers).toMatchObject({ "if-none-match": '"v1"' });
    expect(await notices.listNotices()).toHaveLength(1);
  });

  it("keeps the last answer when the service can't be reached", async () => {
    const notices = await load();
    answer([notice()]);
    await notices.fetchNotices();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    await notices.fetchNotices();

    expect(await notices.listNotices()).toHaveLength(1);
  });

  it("skips a notice it can't read and keeps the rest", async () => {
    const notices = await load();
    answer([notice({ kind: "something-newer" }), notice({ id: "readable" })]);

    await notices.fetchNotices();

    expect((await notices.listNotices()).map((n) => n.id)).toEqual([
      "readable",
    ]);
  });

  it("leaves out dismissed notices and ones past their end, newest first", async () => {
    const notices = await load();
    answer([
      notice({ id: "older", publishedAt: "2026-10-01T00:00:00.000Z" }),
      notice({ id: "newer", publishedAt: "2026-10-09T00:00:00.000Z" }),
      notice({ endsAt: "2026-10-05T00:00:00.000Z", id: "over" }),
      notice({ id: "dismissed" }),
    ]);
    await notices.fetchNotices();

    notices.dismissNotice("dismissed");

    expect(
      (await notices.listNotices(Date.parse("2026-10-10T00:00:00.000Z"))).map(
        (n) => n.id,
      ),
    ).toEqual(["newer", "older"]);
  });

  it("hands a stuck build's notice to the Update pill rather than Help", async () => {
    const notices = await load();
    answer([
      notice({ id: "stuck-build-2.0.0-beta.58", kind: "update" }),
      notice({ id: "other" }),
    ]);
    await notices.fetchNotices();

    expect((await notices.listNotices()).map((n) => n.id)).toEqual(["other"]);
    expect(notices.stuckBuildNotice()?.id).toBe("stuck-build-2.0.0-beta.58");
  });

  it("marks notices seen once Help is up", async () => {
    const notices = await load();
    answer([notice()]);
    await notices.fetchNotices();

    notices.markNoticesSeen(["2026-10-hello-beta"]);

    expect((await notices.listNotices())[0]?.seen).toBe(true);
  });

  it("lets an important notice toast once, one per launch, and a critical one always", async () => {
    let notices = await load();
    answer([
      notice({ id: "quiet" }),
      notice({ id: "loud", severity: "important" }),
      notice({ id: "also-loud", severity: "important" }),
      notice({ id: "louder", severity: "critical" }),
    ]);
    await notices.fetchNotices();

    expect(await notices.claimNoticeToast("quiet")).toBe(false);
    expect(await notices.claimNoticeToast("loud")).toBe(true);
    expect(await notices.claimNoticeToast("also-loud")).toBe(false);
    expect(await notices.claimNoticeToast("louder")).toBe(true);

    // The next launch gets one more, and never one already toasted.
    notices = await load();
    expect(await notices.claimNoticeToast("loud")).toBe(false);
    expect(await notices.claimNoticeToast("louder")).toBe(false);
    expect(await notices.claimNoticeToast("also-loud")).toBe(true);
  });

  it("says where to get a build whose web pages are sandboxed", async () => {
    const notices = await load();
    sandbox.browser = true;
    const [warning] = await notices.listNotices();
    expect(warning).toMatchObject({
      action: { label: "Learn more" },
      kind: "security",
      severity: "important",
      title: "Web pages in the browser aren’t sandboxed",
    });
    expect(warning?.body).toContain(".deb package");
  });

  it("asks for a restart once each time a run falls back to drawing in software", async () => {
    const notices = await load();
    gpu.fallbackAt = "2026-12-21T19:54:44.000Z";
    const [slow] = await notices.listNotices();
    expect(slow).toMatchObject({
      action: { restart: true },
      severity: "critical",
    });
    expect(await notices.claimNoticeToast(slow?.id ?? "")).toBe(true);
    expect(await notices.claimNoticeToast(slow?.id ?? "")).toBe(false);

    gpu.fallbackAt = "2026-12-22T15:00:00.000Z";
    const [again] = await notices.listNotices();
    expect(await notices.claimNoticeToast(again?.id ?? "")).toBe(true);
  });

  it("asks for a restart once the workspace's host process stopped for good", async () => {
    const notices = await load();
    expect(await notices.listNotices()).toEqual([]);
    host.stoppedAt = "2026-12-21T19:54:44.000Z";
    const [stopped] = await notices.listNotices();
    expect(stopped).toMatchObject({
      action: { restart: true },
      severity: "critical",
      title: "Instrument needs to restart",
    });
    expect(await notices.claimNoticeToast(stopped?.id ?? "")).toBe(true);
  });

  it("toasts a notice the app makes itself", async () => {
    const notices = await load();
    sandbox.off = "no-bubblewrap";
    const [warning] = await notices.listNotices();
    expect(await notices.claimNoticeToast(warning?.id ?? "")).toBe(true);
  });
  it("cards only the last update this computer launched into, counting from the last one dismissed", async () => {
    const notices = await load();
    env.version = "2.0.0-beta.60";
    notices.noteUpdate({ from: "2.0.0-beta.58", to: "2.0.0-beta.60" });
    env.version = "2.0.0-beta.61";
    notices.noteUpdate({ from: "2.0.0-beta.60", to: "2.0.0-beta.61" });

    // Neither was dismissed, so the one card covers both, and Help
    // doesn't list it.
    expect(notices.updateCard()).toMatchObject({
      from: "2.0.0-beta.58",
      restarted: false,
      to: "2.0.0-beta.61",
    });
    expect(await notices.listNotices()).toEqual([]);

    // Running another build, the update no longer describes this one.
    env.version = "2.0.0-beta.60";
    expect(notices.updateCard()).toBeNull();
  });

  it("counts from the version just left once the last card was dismissed, and shows it no more", async () => {
    const notices = await load();
    env.version = "2.0.0-beta.60";
    notices.noteUpdate({ from: "2.0.0-beta.58", to: "2.0.0-beta.60" });
    expect(notices.updateCardClosedSinceLaunch()).toBe(false);
    notices.dismissNotice(notices.updateCard()?.id ?? "");
    expect(notices.updateCard()).toBeNull();
    expect(notices.updateCardClosedSinceLaunch()).toBe(true);

    env.version = "2.0.0-beta.61";
    notices.noteUpdate({ from: "2.0.0-beta.60", to: "2.0.0-beta.61" });
    expect(notices.updateCard()).toMatchObject({ from: "2.0.0-beta.60" });
  });

  it("says when the app restarted in view of the person", async () => {
    const notices = await load();
    env.version = "2.0.0-beta.61";
    notices.noteUpdate({
      from: "2.0.0-beta.60",
      restarted: true,
      to: "2.0.0-beta.61",
    });
    expect(notices.updateCard()).toMatchObject({ restarted: true });
  });

  it("says an install the person asked for didn't land, until an update does", async () => {
    const notices = await load();
    env.version = "2.0.0-beta.106";
    notices.noteInstallFailed({
      from: "2.0.0-beta.106",
      to: "2.0.0-beta.108",
    });

    expect(await notices.listNotices()).toMatchObject([
      {
        body: "You’re still on version 2.0.0-beta.106.",
        kind: "update",
        severity: "important",
        title: "Version 2.0.0-beta.108 didn’t install",
      },
    ]);

    env.version = "2.0.0-beta.108";
    notices.noteUpdate({
      asked: true,
      from: "2.0.0-beta.106",
      to: "2.0.0-beta.108",
    });
    expect(await notices.listNotices()).toEqual([]);
    expect(notices.updateCard()).toMatchObject({ to: "2.0.0-beta.108" });
  });

  it("puts a quiet notice in Help while a disk is low, once each time it runs low", async () => {
    const GB = 1024 ** 3;
    const disk = (free: number) => ({
      folder: "/workspace",
      free: free * GB,
      total: 500 * GB,
    });
    const notices = await load();

    notices.noteDiskSpace([disk(80)]);
    expect(await notices.listNotices()).toEqual([]);

    notices.noteDiskSpace([disk(3.2)]);
    const [low] = await notices.listNotices();
    expect(low).toMatchObject({
      body: "3.2 GB of 500 GB is free. Chats can fail to save files until you free up space.",
      severity: "info",
      title: "Your disk is almost full",
    });
    expect(await notices.claimNoticeToast(low?.id ?? "")).toBe(false);

    // Still low, and over the line but under twice it: the same notice,
    // with the space as it is now.
    notices.noteDiskSpace([disk(7)]);
    expect(await notices.listNotices()).toMatchObject([
      { body: expect.stringContaining("7.0 GB"), id: low?.id },
    ]);

    notices.dismissNotice(low?.id ?? "");
    notices.noteDiskSpace([disk(2)]);
    expect(await notices.listNotices()).toEqual([]);

    // Runs low again later: a new notice, whatever was done with the last.
    notices.noteDiskSpace([disk(12)]);
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] });
    notices.noteDiskSpace([disk(4)]);
    vi.useRealTimers();
    expect(await notices.listNotices()).toMatchObject([
      { title: "Your disk is almost full" },
    ]);
    expect((await notices.listNotices())[0]?.id).not.toBe(low?.id);
  });

  it("says on a new tab that a disk is filling up, against what it had a month ago", async () => {
    const GB = 1024 ** 3;
    const DAY = 24 * 60 * 60 * 1000;
    const start = new Date(2026, 5, 1, 12).getTime();
    const notices = await load();
    /** Measures the disk on a day, with this many GB free. */
    const measure = (day: number, free: number) => {
      vi.setSystemTime(start + day * DAY);
      notices.noteDiskSpace([
        { folder: "/workspace", free: free * GB, total: 494 * GB },
      ]);
      return notices.newTabDiskNotice();
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect(measure(0, 61)).toBeNull();
      // As low, with nothing a month old to compare it with.
      expect(measure(10, 18)).toBeNull();
      expect(measure(30, 18)).toMatchInlineSnapshot(`
        {
          "body": "18 GB of 494 GB is free, down from 61 GB a month ago.",
          "id": "disk-filling",
          "isInHelp": false,
          "prompt": "My disk is filling up. Find what's taking up the most space on this computer and suggest what I could safely remove. Then offer to check it every month and tell me when it's getting full.",
          "title": "Your disk is filling up",
        }
      `);
      // Hovering over the line it crossed.
      expect(measure(30, 35)).not.toBeNull();
      expect(measure(30, 45)).toBeNull();
      // Low all month, so it isn't filling up.
      expect(measure(40, 18)).toBeNull();
      // Months later the readings are too old to compare with.
      measure(41, 200);
      expect(measure(120, 18)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says on a new tab what Help says of a disk almost full, until it is dismissed or the disk is full", async () => {
    const GB = 1024 ** 3;
    const disk = (free: number) => ({
      folder: "/workspace",
      free: free * GB,
      total: 500 * GB,
    });
    const notices = await load();
    notices.noteDiskSpace([disk(3)]);
    const [low] = await notices.listNotices();
    expect(notices.newTabDiskNotice()).toMatchObject({
      body: low?.body,
      id: low?.id,
      isInHelp: true,
      prompt: low?.ask?.prompt,
    });

    notices.dismissNotice(low?.id ?? "");
    expect(notices.newTabDiskNotice()).toBeNull();
    notices.noteDiskSpace([disk(0.9)]);
    expect(notices.newTabDiskNotice()).not.toBeNull();
    notices.noteDiskSpace([disk(0.01)]);
    expect(notices.newTabDiskNotice()).toBeNull();
  });

  it("toasts once as a low disk nears full, whatever else has toasted", async () => {
    const MB = 1024 ** 2;
    const disk = (free: number) => ({
      folder: "/workspace",
      free: free * MB,
      total: 500 * 1024 * MB,
    });
    const notices = await load();
    answer([notice({ id: "loud", severity: "important" })]);
    await notices.fetchNotices();
    expect(await notices.claimNoticeToast("loud")).toBe(true);
    notices.dismissNotice("loud");

    // Dismissed while it was only low: nearing full still says so.
    notices.noteDiskSpace([disk(3000)]);
    notices.dismissNotice((await notices.listNotices())[0]?.id ?? "");
    notices.noteDiskSpace([disk(820)]);
    const [near] = await notices.listNotices();
    expect(near).toMatchObject({
      ask: { label: "Find what’s taking up space" },
      body: expect.stringContaining("820 MB of 500 GB is free."),
      severity: "important",
      title: "Your disk is almost full",
    });
    expect(await notices.claimNoticeToast(near?.id ?? "")).toBe(true);

    // Up over the line and back while it is still low: the same notice,
    // which has had its toast.
    notices.noteDiskSpace([disk(4000)]);
    notices.noteDiskSpace([disk(500)]);
    expect(await notices.listNotices()).toMatchObject([{ id: near?.id }]);
    expect(await notices.claimNoticeToast(near?.id ?? "")).toBe(false);

    notices.noteDiskSpace([disk(12_000)]);
    expect(await notices.listNotices()).toEqual([]);
  });

  it("takes a small disk as nearly full by its size", async () => {
    const MB = 1024 ** 2;
    const notices = await load();
    notices.noteDiskSpace([
      { folder: "/workspace", free: 820 * MB, total: 32 * 1024 * MB },
    ]);
    expect(await notices.listNotices()).toMatchObject([{ severity: "info" }]);
  });

  it("warns loudly while a disk is full, and more quietly once there is room to save", async () => {
    const MB = 1024 ** 2;
    const disk = (free: number) => ({
      folder: "/workspace",
      free: free * MB,
      total: 500 * 1024 * MB,
    });
    const notices = await load();

    // Dismissed while it was only low: a full disk still says so.
    notices.noteDiskSpace([disk(3000)]);
    notices.dismissNotice((await notices.listNotices())[0]?.id ?? "");
    notices.noteDiskSpace([disk(12)]);
    const [full] = await notices.listNotices();
    expect(full).toMatchObject({
      severity: "critical",
      title: "Your disk is full",
    });
    expect(await notices.claimNoticeToast(full?.id ?? "")).toBe(true);

    // Over the line, but not by much more than it had: the same notice.
    notices.noteDiskSpace([disk(110)]);
    expect(await notices.listNotices()).toMatchObject([{ id: full?.id }]);

    notices.noteDiskSpace([disk(900)]);
    expect(await notices.listNotices()).toMatchObject([
      { severity: "important", title: "Your disk is almost full" },
    ]);

    // A save the system refused with space still shown as free.
    notices.noteDiskSpace([disk(900)], { saveFailed: true });
    expect(await notices.listNotices()).toMatchObject([
      { title: "Your disk is full" },
    ]);
    notices.noteDiskSpace([disk(950)]);
    expect(await notices.listNotices()).toMatchObject([
      { title: "Your disk is full" },
    ]);
    notices.noteDiskSpace([disk(1100)]);
    expect(await notices.listNotices()).toMatchObject([
      { severity: "important", title: "Your disk is almost full" },
    ]);
  });

  it("warns loudly while the agent's programs have no sandbox, and comes back with the next build", async () => {
    const notices = await load();
    sandbox.off = "user-namespaces-closed";
    const [warning] = await notices.listNotices();
    expect(warning).toMatchObject({
      action: { label: "Open Settings", settings: "Permissions" },
      kind: "security",
      severity: "critical",
      title: "The sandbox isn’t working on this computer",
    });
    notices.dismissNotice(warning?.id ?? "");
    expect(await notices.listNotices()).toEqual([]);

    env.version = "2.0.0-beta.59";
    expect(await notices.listNotices()).toHaveLength(1);
  });

  it("warns loudly on Windows when its sandbox can't hold the programs, which still run", async () => {
    const notices = await load();
    sandbox.off = "windows";
    const [warning] = await notices.listNotices();
    expect(warning).toMatchObject({
      action: { label: "Open Settings", settings: "Permissions" },
      body: "Instrument can’t use Windows’ sandbox on this computer, so programs like Python scripts can reach any file you can.",
      kind: "security",
      severity: "critical",
      title: "Programs Instrument runs can reach all your files",
    });
    notices.dismissNotice(warning?.id ?? "");
    expect(await notices.listNotices()).toEqual([]);

    env.version = "2.0.0-beta.59";
    expect(await notices.listNotices()).toHaveLength(1);
  });

  it("quiets the warning once the person chose to run programs anyway", async () => {
    const notices = await load();
    sandbox.off = "no-bubblewrap";
    prefs.runAnyway = true;
    expect(await notices.listNotices()).toMatchObject([
      {
        severity: "info",
        title: "Programs Instrument runs can reach all your files",
      },
    ]);
  });

  it("lists the notices without the sandbox's after a short wait on a run that answers nothing", async () => {
    const notices = await load();
    host.held = true;
    vi.useFakeTimers();
    try {
      const listed = notices.listNotices();
      await vi.advanceTimersByTimeAsync(2000);
      expect(await listed).toEqual([]);
    } finally {
      vi.useRealTimers();
      host.held = false;
    }
  });

  it("describes what it found about the sandbox for a report, one problem per cause", async () => {
    const notices = await load();
    sandbox.off = "no-seatbelt";
    expect(await notices.describeCondition("sandbox-off")).toEqual({
      fingerprint: "condition:sandbox-off:no-seatbelt",
      found: expect.arrayContaining([
        "sandboxOff: no-seatbelt",
        "runProgramsWithoutSandbox: false",
      ]),
    });
  });

  describe("a folder opened with its .instrument taken out", () => {
    it("says the chats weren't there and how to put them back", async () => {
      const notices = await load();
      notices.noteStartedOver("/Users/mac-user/Documents/Instrument");

      expect(await notices.listNotices()).toMatchObject([
        {
          body: expect.stringMatching(
            /^Instrument couldn’t find your chats in “Instrument”, so it started fresh there\. If you deleted its \.instrument folder by mistake, quit Instrument, restore the folder from the .+, and open Instrument again\.$/,
          ),
          severity: "important",
          title: "Your chats weren’t in your Instrument folder",
        },
      ]);
    });
  });

  describe("accounts signed out without the person asking", () => {
    /** The workspace says new chats run on the Claude account. */
    const newChatsRunOnClaude = async () => {
      const { takeAgentFacts } = await import("./agent-facts");
      takeAgentFacts({
        atWork: { chats: [], pages: [] },
        connections: {
          accounts: [],
          disabled: [],
          keys: [],
          newChatsRunOn: { id: "claude-account", model: "Claude Opus 5.5" },
          people: [],
          signedOut: [],
        },
        schedules: { any: false, here: false, underWay: [] },
      });
    };

    it("asks loudly when new chats start on the account, and quietly otherwise", async () => {
      const notices = await load();
      // A millisecond apart, so newest-first never rests on a tie.
      vi.useFakeTimers({
        now: Date.parse("2026-11-16T12:00:00Z"),
        toFake: ["Date"],
      });
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      vi.setSystemTime(Date.parse("2026-11-16T12:00:00.001Z"));
      notices.noteSignedOut("chatgpt-account", [
        { id: "01J0000000000000000000000A", label: "me@example.com" },
      ]);
      vi.useRealTimers();
      await newChatsRunOnClaude();

      expect(
        (await notices.listNotices()).map(
          ({ action, body, severity, title }) => ({
            action,
            body,
            severity,
            title,
          }),
        ),
      ).toMatchInlineSnapshot(`
        [
          {
            "action": {
              "label": "Sign in again",
              "setting": "chatgpt-account",
              "settings": "Providers",
            },
            "body": "Sign in to me@example.com again to use its models.",
            "severity": "info",
            "title": "You’re signed out of ChatGPT",
          },
          {
            "action": {
              "label": "Sign in again",
              "setting": "claude-account",
              "settings": "Providers",
            },
            "body": "Sign in again to keep using Claude Opus 5.5.",
            "severity": "critical",
            "title": "You’re signed out of Claude",
          },
        ]
      `);
    });

    it("toasts the loud one", async () => {
      const notices = await load();
      await newChatsRunOnClaude();
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);

      expect(
        await notices.claimNoticeToast(
          (await notices.listNotices())[0]?.id ?? "",
        ),
      ).toBe(true);
    });

    it("goes once the account is signed in again or removed", async () => {
      const notices = await load();
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      notices.noteSignedOut("claude-account", []);

      expect(await notices.listNotices()).toEqual([]);
    });

    // Each launch reads the account again, so the same answer must not
    // raise the notice the person has already dismissed.
    it("stays dismissed while the account stays signed out, and comes back the next time", async () => {
      const notices = await load();
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      notices.dismissNotice((await notices.listNotices())[0]?.id ?? "");

      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      expect(await notices.listNotices()).toEqual([]);

      notices.noteSignedOut("claude-account", []);
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      expect(await notices.listNotices()).toHaveLength(1);
    });

    it("leaves the other type's accounts alone", async () => {
      const notices = await load();
      notices.noteSignedOut("claude-account", [{ id: "claude-account" }]);
      notices.noteSignedOut("chatgpt-account", []);

      expect(notices.signedOutAccounts()).toMatchObject([
        { id: "claude-account", type: "claude-account" },
      ]);
    });
  });
});
