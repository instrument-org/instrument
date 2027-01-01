import ms from "ms";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  dueAccountOffer,
  noteAccountOfferShown,
  noteDictation,
  setDictationUsesAccount,
} from "./account-offer";

const preferences = vi.hoisted(() => new Map<string, unknown>());
const machine = vi.hoisted(() => new Map<string, unknown>());
const network = vi.hoisted(() => ({ status: "online" }));

vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => preferences,
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => machine,
}));
vi.mock("@/electron-main/lib/network-status", () => ({
  getNetworkStatus: () => network.status,
}));

const slow = () => {
  noteDictation({ waitMs: 6000 });
};
const fine = () => {
  noteDictation({ waitMs: 900 });
};
const failed = () => {
  noteDictation("failed");
};

beforeEach(() => {
  vi.useFakeTimers();
  preferences.clear();
  machine.clear();
  network.status = "online";
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  { due: undefined, went: [slow] },
  { due: "slow", went: [slow, fine, slow] },
  // Not on the heels of a quick one.
  { due: undefined, went: [slow, slow, fine] },
  // The first is too long ago.
  { due: undefined, went: [slow, fine, fine, slow] },
  { due: "failed", went: [failed, failed] },
  { due: undefined, went: [slow, failed] },
])("is due after two of the last three went badly: $due", ({ due, went }) => {
  for (const note of went) {
    note();
  }
  expect(dueAccountOffer()).toBe(due);
});

it("counts a canceled recording only once its wait was slow", () => {
  slow();
  slow();
  noteDictation({ isCanceled: true, waitMs: 500 });
  expect(dueAccountOffer()).toBe("slow");
  machine.clear();
  noteDictation({ isCanceled: true, waitMs: 6000 });
  slow();
  expect(dueAccountOffer()).toBe("slow");
});

it("waits for the account to be reachable", () => {
  slow();
  slow();
  network.status = "offline";
  expect(dueAccountOffer()).toBeUndefined();
  network.status = "online";
  expect(dueAccountOffer()).toBe("slow");
});

it("comes back once, a week after it was closed without an answer", () => {
  slow();
  slow();
  noteAccountOfferShown();
  slow();
  vi.advanceTimersByTime(ms("6 days"));
  expect(dueAccountOffer()).toBeUndefined();
  vi.advanceTimersByTime(ms("1 day"));
  expect(dueAccountOffer()).toBe("slow");
  noteAccountOfferShown();
  slow();
  vi.advanceTimersByTime(ms("1 year"));
  expect(dueAccountOffer()).toBeUndefined();
});

it("is never made again after Not now, however slow it stays", () => {
  setDictationUsesAccount(false);
  slow();
  slow();
  vi.advanceTimersByTime(ms("1 year"));
  expect(dueAccountOffer()).toBeUndefined();
  expect(preferences.get("dictationUsesAccount")).toBe(false);
});
