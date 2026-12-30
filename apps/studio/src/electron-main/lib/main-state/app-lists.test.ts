import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  style: "Light",
  use: {} as Record<string, number>,
}));
vi.mock("@/electron-main/lib/app-use", () => ({ appUse: () => mocks.use }));
vi.mock("@/electron-main/lib/mac-icon-style", () => ({
  macIconStyle: () => mocks.style,
}));

vi.mock("@/electron-main/lib/system-country", () => ({
  systemCountry: () => "DE",
}));

const { publisher } = await import("@/electron-main/rpc/publisher");
const { appListsState } = await import("./app-lists");

it("tells a new style of Mac apps' icons only once the icons of the last are dropped", async () => {
  const pushed: unknown[] = [];
  const stop = appListsState.changes((changed) => {
    pushed.push(changed);
  });

  mocks.style = "Dark";
  mocks.use = { notes: 2 };
  publisher.publish("apps.use-updated", null);
  await Promise.resolve();
  publisher.publish("apps.mac-icons-restyled", null);
  await Promise.resolve();
  stop();

  expect(pushed).toEqual([
    { appLists: { country: "DE", macIconStyle: "Light", use: { notes: 2 } } },
    { appLists: { country: "DE", macIconStyle: "Dark", use: { notes: 2 } } },
  ]);
});
