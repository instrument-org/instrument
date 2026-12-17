import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Account = { planName?: string; state: string; tier: string };

const main = vi.hoisted(() => ({
  account: { state: "plan-required", tier: "free" } as Account,
  commands: [] as { command: unknown; window: number }[],
  defaultModel: undefined as string | undefined,
  defaultsPicked: 0,
  focused: [] as (number | undefined)[],
  isOffline: false,
  isSetupUp: false,
  opened: [] as { page: string; plan?: string }[],
  reads: 0,
  token: "mine" as string | undefined,
  trial: "available",
  windows: [1, 2],
}));

vi.mock("@/electron-main/lib/hosted-features", () => ({
  lastHostedRefusalAt: () => 0,
  recordHostedFeatures: vi.fn(),
  setHostedFeaturesReader: vi.fn(),
}));
vi.mock("@/electron-main/lib/hosted-limiter", () => ({
  recordHostedLimits: vi.fn(),
}));
vi.mock("@/electron-main/lib/notices", () => ({ fetchNotices: vi.fn() }));
vi.mock("@/electron-main/platform-api/client", () => ({
  platformApiRpcClient: {
    billing: {
      status: {
        call: () => {
          main.reads += 1;
          return main.isOffline
            ? Promise.reject(new Error("offline"))
            : Promise.resolve({
                account: main.account,
                plan: main.account.planName ?? "free",
                trial: { state: main.trial },
              });
        },
      },
    },
  },
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  getToken: () => main.token,
}));
vi.mock("@/electron-main/lib/billing-website", () => ({
  openBillingWebsite: (page: { page: string }) => {
    main.opened.push(page);
    return Promise.resolve();
  },
}));
vi.mock("@/electron-main/lib/set-default-model", () => ({
  setDefaultModel: () => {
    main.defaultsPicked += 1;
    return Promise.resolve();
  },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getDefaultModelURI: () => main.defaultModel,
}));
vi.mock("@/electron-main/lib/setup-state", () => ({
  isSetupUp: () => main.isSetupUp,
}));
vi.mock("@/electron-main/windows/app-window", () => {
  const windows = () =>
    main.windows.map((id) => ({
      isDestroyed: () => false,
      webContents: { id },
    }));
  return { getAppWindow: () => windows()[0] ?? null, getAppWindows: windows };
});
vi.mock("@/electron-main/windows/foreground", () => ({
  focusAppWindow: (id?: number) => main.focused.push(id),
}));
vi.mock("@/electron-main/windows/window-command", () => ({
  commandWindow: (window: { webContents: { id: number } }, command: unknown) =>
    main.commands.push({ command, window: window.webContents.id }),
}));

import { readBillingStatus } from "@/electron-main/lib/billing-status";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  closeWebsiteWait,
  googleAnswered,
  openWebsiteAgain,
  receiveAppOpen,
  takeLatePlan,
  waitOnGoogle,
  waitOnPlans,
  websiteWaitEnded,
  websiteWaitIn,
} from "./website-wait";

const MINUTE = 60_000;
const paid = (planName = "Plus") => {
  main.account = { planName, state: "active", tier: "paid" };
};
const openAgain = () => {
  main.opened.push({ page: "again" });
  return Promise.resolve();
};
const seePlans = (from: Partial<Parameters<typeof waitOnPlans>[0]> = {}) =>
  waitOnPlans({
    openAgain,
    place: "dialog",
    wants: "plan",
    windowId: 1,
    ...from,
  });
let accounts = 0;
const stageIn = (window: number) => websiteWaitIn(window).wait?.stage;

beforeEach(async () => {
  vi.useFakeTimers();
  accounts += 1;
  Object.assign(main, {
    account: { state: "plan-required", tier: "free" },
    commands: [],
    defaultModel: undefined,
    defaultsPicked: 0,
    focused: [],
    isOffline: false,
    isSetupUp: false,
    opened: [],
    reads: 0,
    token: `account-${accounts}`,
    trial: "available",
    windows: [1, 2],
  });
  // The button that starts a trip shows what a read of the account said.
  await readBillingStatus();
  main.reads = 0;
});

afterEach(() => {
  // Signing out ends whatever a test left waiting.
  main.token = undefined;
  publisher.publish("session.apiBearerToken.updated", null);
  vi.useRealTimers();
});

describe("a plan bought on the website", () => {
  it("finishes the dialog in place, in the window that asked, and stops reading", async () => {
    const id = seePlans();
    const ended = websiteWaitEnded(1);
    expect(websiteWaitIn(1).wait).toEqual({
      id,
      stage: "plans",
      wants: "plan",
    });
    expect(websiteWaitIn(2).wait).toBeNull();

    paid();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(websiteWaitIn(1).wait).toEqual({ got: "plan", id, stage: "landed" });
    expect(main.focused).toEqual([1]);

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(main.reads).toBe(1);

    closeWebsiteWait(1);
    await expect(ended).resolves.toBe("landed");
    expect(websiteWaitIn(1)).toEqual({ late: null, wait: null });
  });

  it("picks the default model where none is stored, seen or closed", async () => {
    seePlans();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(main.defaultsPicked).toBe(0);
    paid();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(main.defaultsPicked).toBe(1);

    main.defaultModel = "theirs";
    seePlans();
    closeWebsiteWait(1);
    paid("Pro");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(websiteWaitIn(1).late).toMatchObject({ got: "plan" });
    expect(main.defaultsPicked).toBe(1);

    main.defaultModel = undefined;
    seePlans();
    closeWebsiteWait(1);
    paid("Max");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(main.defaultsPicked).toBe(2);
  });

  it("is sent to every window as it lands, at one read of the account", async () => {
    await readBillingStatus();
    const sent: unknown[] = [];
    const stop = publisher.subscribe("billing.status-changed", (status) => {
      sent.push(status.account);
    });
    main.reads = 0;
    seePlans();
    paid();
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(sent).toEqual([main.account]);
    expect(main.reads).toBe(1);
  });

  it("is a trial when that is what started", async () => {
    seePlans({ wants: "trial" });
    main.account = { state: "active", tier: "trial" };
    main.trial = "active";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(websiteWaitIn(1).wait).toMatchObject({ got: "trial" });
  });

  it("is only what the account did not have: a trial that was running, a plan moved up", async () => {
    main.account = { state: "active", tier: "trial" };
    main.trial = "active";
    await readBillingStatus();
    seePlans();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stageIn(1)).toBe("plans");
    paid("Plus");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("landed");
    closeWebsiteWait(1);

    seePlans();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stageIn(1)).toBe("plans");
    paid("Max");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("landed");
  });

  it("is seen by a read another part of the app asked for", async () => {
    seePlans();
    paid();
    await readBillingStatus();
    expect(stageIn(1)).toBe("landed");
  });
});

describe("reading the account", () => {
  it("reads at once on Open Instrument and on focus, as one read", async () => {
    seePlans();
    paid();
    receiveAppOpen(undefined);
    publisher.publish("window.focus-changed", { webContentsId: 1 });
    publisher.publish("window.focus-changed", { webContentsId: 2 });
    void readBillingStatus();
    await vi.advanceTimersByTimeAsync(0);
    expect(main.reads).toBe(1);
    expect(stageIn(1)).toBe("landed");
  });

  it("stays within the API's limit however often the window changes", async () => {
    seePlans();
    for (let second = 0; second < 60; second += 1) {
      publisher.publish("window.focus-changed", { webContentsId: 1 });
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(main.reads).toBeGreaterThan(5);
    expect(main.reads).toBeLessThanOrEqual(12);
  });

  it("is not sent to the windows once another account signed in during it", async () => {
    await readBillingStatus();
    const sent = vi.fn();
    const stop = publisher.subscribe("billing.status-changed", sent);
    paid();
    const underWay = readBillingStatus();
    main.token = "theirs";
    await underWay;
    stop();
    expect(sent).not.toHaveBeenCalled();
  });
  it("does not join a read made with another account's token", async () => {
    const first = readBillingStatus();
    main.token = "theirs";
    const second = readBillingStatus();
    await Promise.all([first, second]);
    expect(main.reads).toBe(2);
  });
});

describe("coming back with no plan", () => {
  it("says so only after a second read, and still finishes in place later", async () => {
    seePlans();
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(3000);
    expect(stageIn(1)).toBe("plans");
    await vi.advanceTimersByTimeAsync(1000);
    expect(stageIn(1)).toBe("no-plan");

    paid();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("landed");
  });

  it("goes by the second read when the payment is a moment behind", async () => {
    seePlans();
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    paid();
    await vi.advanceTimersByTimeAsync(3000);
    expect(stageIn(1)).toBe("landed");
  });

  it("is never concluded from a read that failed", async () => {
    seePlans();
    main.isOffline = true;
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("plans");
  });

  it("waits again once the page is opened again", async () => {
    seePlans();
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(4000);
    await openWebsiteAgain(1);
    expect(main.opened).toEqual([{ page: "again" }]);
    expect(stageIn(1)).toBe("plans");
  });

  it("ends setup's wait, which goes back to its choices", async () => {
    seePlans({ place: "setup" });
    const ended = websiteWaitEnded(1);
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(4000);
    await expect(ended).resolves.toBe("no-plan");
  });

  it.each([
    ["a plan", () => paid("Basic"), "Pro"],
    [
      "a running trial",
      () => {
        main.account = { state: "active", tier: "trial" };
        main.trial = "active";
      },
      "Basic",
    ],
  ])(
    "only closes the dialog over %s they already had, and goes on noticing",
    async (_name, has, buys) => {
      has();
      await readBillingStatus();
      seePlans();
      receiveAppOpen(undefined);
      await vi.advanceTimersByTimeAsync(3000);
      expect(stageIn(1)).toBe("plans");
      const ended = websiteWaitEnded(1);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(ended).resolves.toBe("closed");
      expect(websiteWaitIn(1)).toEqual({ late: null, wait: null });

      paid(buys);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(websiteWaitIn(1).late).toMatchObject({ got: "plan" });
    },
  );

  it("closes over a plan they already had once half an hour is up too", async () => {
    paid("Basic");
    await readBillingStatus();
    seePlans();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(websiteWaitIn(1)).toEqual({ late: null, wait: null });
  });

  it("is what half an hour with nothing comes to, and reading stops", async () => {
    seePlans();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(stageIn(1)).toBe("no-plan");
    const { reads } = main;
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(main.reads).toBe(reads);
  });
});

describe("a plan that lands after the dialog was closed", () => {
  it("is said once, in the window that asked, without taking focus", async () => {
    const id = seePlans();
    const ended = websiteWaitEnded(1);
    closeWebsiteWait(1);
    await expect(ended).resolves.toBe("closed");
    expect(websiteWaitIn(1).wait).toBeNull();

    paid();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(websiteWaitIn(1)).toEqual({ late: { got: "plan", id }, wait: null });
    expect(websiteWaitIn(2).late).toBeNull();
    expect(main.focused).toEqual([]);

    expect(takeLatePlan(id)).toBe(true);
    expect(takeLatePlan(id)).toBe(false);
    expect(websiteWaitIn(1).late).toBeNull();
    await vi.advanceTimersByTimeAsync(MINUTE);
    await readBillingStatus();
    expect(websiteWaitIn(1).late).toBeNull();
  });

  it("is noticed at once on Open Instrument", async () => {
    seePlans();
    closeWebsiteWait(1);
    paid();
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(websiteWaitIn(1).late).toMatchObject({ got: "plan" });
  });

  it("is said by the window in front when the one that asked is gone", async () => {
    seePlans();
    main.windows = [2];
    publisher.publish("windows.changed", null);
    paid();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(websiteWaitIn(2).late).toMatchObject({ got: "plan" });
  });

  it("is noticed by a later read once the half hour is up", async () => {
    seePlans();
    closeWebsiteWait(1);
    await vi.advanceTimersByTimeAsync(45 * MINUTE);
    paid();
    await vi.advanceTimersByTimeAsync(45 * MINUTE);
    expect(websiteWaitIn(1).late).toBeNull();
    await readBillingStatus();
    expect(websiteWaitIn(1).late).toMatchObject({ got: "plan" });
  });

  it("is not a plan the account had with nothing waited on, or another account's", async () => {
    paid();
    await readBillingStatus();
    expect(websiteWaitIn(1).late).toBeNull();

    main.account = { state: "plan-required", tier: "free" };
    await readBillingStatus();
    seePlans();
    closeWebsiteWait(1);
    main.token = "theirs";
    publisher.publish("session.apiBearerToken.updated", null);
    paid();
    await readBillingStatus();
    expect(websiteWaitIn(1).late).toBeNull();
  });
});

describe("an account not read before the trip", () => {
  const notReadYet = () => {
    main.token = `${main.token}-unread`;
  };

  it("is read at once, so the plan it had is neither news nor missing", async () => {
    notReadYet();
    paid("Basic");
    seePlans();
    await vi.advanceTimersByTimeAsync(0);
    expect(main.reads).toBe(1);
    expect(stageIn(1)).toBe("plans");
    receiveAppOpen(undefined);
    await vi.advanceTimersByTimeAsync(4000);
    expect(websiteWaitIn(1)).toEqual({ late: null, wait: null });

    paid("Pro");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(websiteWaitIn(1).late).toMatchObject({ got: "plan" });
  });

  it("goes by the first read that answers, and by none over half an hour offline", async () => {
    notReadYet();
    paid("Basic");
    main.isOffline = true;
    seePlans();
    await vi.advanceTimersByTimeAsync(20_000);
    main.isOffline = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("plans");
    closeWebsiteWait(1);

    notReadYet();
    main.isOffline = true;
    seePlans();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(websiteWaitIn(1)).toEqual({ late: null, wait: null });
  });

  it("still has no plan to come back to when that read found none", async () => {
    notReadYet();
    seePlans();
    await vi.advanceTimersByTimeAsync(0);
    paid();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("landed");
  });
});

describe("two windows", () => {
  it("moves the one wait to the window that asked last", async () => {
    seePlans({ windowId: 1 });
    const first = websiteWaitEnded(1);
    seePlans({ windowId: 2 });
    await expect(first).resolves.toBe("closed");
    expect(stageIn(1)).toBeUndefined();
    expect(stageIn(2)).toBe("plans");
    closeWebsiteWait(1);
    expect(stageIn(2)).toBe("plans");
  });
});

describe("bringing their own AI from the website", () => {
  it("ends setup's wait with it", async () => {
    main.isSetupUp = true;
    seePlans({ place: "setup" });
    const ended = websiteWaitEnded(1);
    receiveAppOpen("subscriptions");
    await expect(ended).resolves.toBe("use-subscription");
    receiveAppOpen("subscriptions");
    expect(main.commands).toEqual([]);
  });

  it("opens Add a provider where the dialog was, and with nothing waiting", async () => {
    seePlans({ windowId: 2 });
    const ended = websiteWaitEnded(2);
    receiveAppOpen("subscriptions");
    await expect(ended).resolves.toBe("closed");
    expect(stageIn(2)).toBeUndefined();
    main.token = undefined;
    publisher.publish("session.apiBearerToken.updated", null);
    receiveAppOpen("subscriptions");
    expect(main.commands).toEqual([
      { command: { type: "addProvider" }, window: 2 },
      { command: { type: "addProvider" }, window: 1 },
    ]);
  });
});

describe("a Google sign-in", () => {
  const signIn = () =>
    waitOnGoogle({
      openAgain,
      place: "dialog",
      purpose: "models",
      windowId: 1,
    }).id;

  it("goes on to the plans in the same dialog, whose page is a new link", async () => {
    main.token = undefined;
    const id = signIn();
    expect(websiteWaitIn(1).wait).toEqual({
      id,
      purpose: "models",
      stage: "google",
    });
    main.token = "mine";
    publisher.publish("session.apiBearerToken.updated", null);
    googleAnswered(id, { on: true });
    expect(websiteWaitIn(1).wait).toEqual({
      id,
      stage: "plans",
      wants: "plan",
    });
    await openWebsiteAgain(1);
    expect(main.opened).toEqual([{ page: "plans" }]);
    paid();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stageIn(1)).toBe("landed");
  });

  it("takes the dialog away when it ends there, and reads nothing", async () => {
    const id = signIn();
    googleAnswered(id, { on: false });
    expect(websiteWaitIn(1).wait).toBeNull();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(main.reads).toBe(0);
  });

  it("is given up by closing it", () => {
    signIn();
    expect(closeWebsiteWait(1)).toBe("google");
    expect(websiteWaitIn(1).wait).toBeNull();
  });
});
