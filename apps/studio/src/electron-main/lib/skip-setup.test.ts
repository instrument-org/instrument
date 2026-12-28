import { beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  did: [] as string[],
  isSetupUp: true,
  response: 0,
  whileAsked: () => {},
}));
vi.mock("electron", () => ({
  dialog: {
    showMessageBox: () => {
      app.whileAsked();
      return Promise.resolve({ response: app.response });
    },
  },
}));
vi.mock("@/electron-main/getting-started/make-getting-started", () => ({
  gettingStartedAfterSetup: () => app.did.push("getting started"),
}));
vi.mock("@/electron-main/lib/setup-state", () => ({
  finishSetup: () => app.did.push("finish"),
  isSetupUp: () => app.isSetupUp,
}));
vi.mock("@/electron-main/lib/upgrade-intros", () => ({
  finishUpgradeIntro: (id: string) => app.did.push(`seen ${id}`),
}));
vi.mock("@/electron-main/lib/workspace-run", () => ({
  getWorkspaceRun: () => ({ kind: "placed" }),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  getAppWindow: () => null,
  reloadAppWindows: () => app.did.push("reload"),
}));

const { askToSkipSetup } = await import("./skip-setup");

beforeEach(() => {
  app.did = [];
  app.isSetupUp = true;
  app.response = 0;
  app.whileAsked = () => {};
});

it("reloads the window before finishing, so what waited on setup reaches the new page", async () => {
  await askToSkipSetup();
  expect(app.did).toEqual([
    "seen text-size",
    "reload",
    "finish",
    "getting started",
  ]);
});

it("leaves setup alone when canceled", async () => {
  app.response = 1;
  await askToSkipSetup();
  expect(app.did).toEqual([]);
});

it("does nothing when setup finished while it was asking", async () => {
  app.whileAsked = () => {
    app.isSetupUp = false;
  };
  await askToSkipSetup();
  expect(app.did).toEqual([]);
});
