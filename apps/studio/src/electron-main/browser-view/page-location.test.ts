import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import type { WebContents } from "electron";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  contents: new Map<number, unknown>(),
  focused: true,
  records: new Map<number, unknown>(),
  sites: {} as Record<string, unknown>,
  system: "allowed",
}));

vi.mock("electron", () => ({
  BrowserWindow: {
    fromWebContents: () => ({ isFocused: () => mocks.focused }),
  },
  webContents: { fromId: (id: number) => mocks.contents.get(id) },
}));
vi.mock("@/electron-main/lib/mac-native", () => ({
  locationAccess: ({ request }: { request: boolean }) => {
    if (request && mocks.system === "not-asked") {
      mocks.system = "allowed";
    }
    return Promise.resolve(mocks.system);
  },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/site-capture", () => ({
  getSiteCaptureStore: () => ({
    get: () => mocks.sites,
    set: (_key: string, sites: Record<string, unknown>) => {
      mocks.sites = sites;
    },
  }),
}));
vi.mock("./guest-registry", () => ({
  guests: { get: (id: number) => mocks.records.get(id) },
  hostOfGuest: () => ({}),
  isTabGuest: (record?: { role?: string }) => record?.role === "webview",
}));
vi.mock("./log", () => ({ log: { info: vi.fn() } }));
vi.mock("./page-capture", () => ({
  originOf: (url: string) => new URL(url).origin,
}));

const {
  allowLocation,
  answerLocationAsk,
  handleLocationRequest,
  hasLocation,
  listLocations,
  setSiteLocation,
} = await import("./page-location");

const PAGE = "https://maps.example.com";

let nextId = 1;

/** A tab's guest at `PAGE` a person is looking at, and just clicked in unless told otherwise. */
function guest({ clicked = true, shown = true } = {}) {
  const id = nextId++;
  // Cast: the id is a plain string in a test.
  const targetId = `tab_${id}` as BrowserTargetId;
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const listen = (name: string, handler: (...args: unknown[]) => void) => {
    handlers.set(name, handler);
  };
  let url = `${PAGE}/near-me`;
  const fake = {
    getURL: () => url,
    id,
    isDestroyed: () => false,
    on: listen,
    once: listen,
    reload: vi.fn(),
  };
  mocks.contents.set(id, fake);
  mocks.records.set(id, {
    entry: { shown, targetId },
    role: "webview",
    userInputAt: clicked ? Date.now() : 0,
  });
  // Cast: only the members above are read.
  const contents = fake as unknown as WebContents;
  return {
    contents,
    goTo: (next: string) => {
      url = next;
      handlers.get("did-navigate")?.({}, next);
    },
    reload: fake.reload,
    request: () =>
      new Promise<boolean>((resolve) => {
        handleLocationRequest(contents, resolve);
      }),
    state: () =>
      listLocations().find((each) => each.targetId === targetId)?.state,
    targetId,
  };
}

const realPlatform = process.platform;
const onPlatform = (platform: NodeJS.Platform) => {
  Object.defineProperty(process, "platform", { value: platform });
};

beforeEach(() => {
  mocks.focused = true;
  mocks.sites = {};
  mocks.system = "allowed";
  onPlatform("darwin");
});
afterEach(() => {
  onPlatform(realPlatform);
});

it("asks after a click, once for requests made together, and lets both have it", async () => {
  const page = guest();
  const both = [page.request(), page.request()];
  expect(page.state()).toBe("asking");
  expect(hasLocation(page.contents)).toBe(false);
  answerLocationAsk(page.targetId, "once");
  expect(await Promise.all(both)).toEqual([true, true]);
  expect(page.state()).toBe("allowed");
  expect(hasLocation(page.contents)).toBe(true);
  expect(mocks.sites).toEqual({});
});

it("keeps its ask up when the page gives up waiting and asks again", async () => {
  const page = guest();
  const first = page.request();
  vi.useFakeTimers({ now: Date.now() + 10_000 });
  const again = page.request();
  vi.useRealTimers();
  expect(page.state()).toBe("asking");
  answerLocationAsk(page.targetId, "once");
  expect(await Promise.all([first, again])).toEqual([true, true]);
});

it("keeps an always for the site beside its microphone answer", async () => {
  mocks.sites = { [PAGE]: { audio: "allow" } };
  const page = guest();
  const asked = page.request();
  answerLocationAsk(page.targetId, "always");
  await asked;
  expect(mocks.sites).toEqual({
    [PAGE]: { audio: "allow", location: "allow" },
  });
  expect(await guest({ clicked: false }).request()).toBe(true);
});

it("refuses a page no person clicked in, then has it from the omnibar's Allow", async () => {
  const page = guest({ clicked: false });
  expect(await page.request()).toBe(false);
  expect(page.state()).toBe("refused");
  allowLocation(page.targetId);
  expect(page.reload).toHaveBeenCalled();
  page.goTo(`${PAGE}/near-me`);
  expect(await page.request()).toBe(true);
});

it("lets a tab out of sight have it where its site always may", async () => {
  mocks.sites = { [PAGE]: { location: "allow" } };
  expect(await guest({ clicked: false, shown: false }).request()).toBe(true);
});

it("lets a page allowed this time have it again once its window is behind", async () => {
  const page = guest();
  const asked = page.request();
  answerLocationAsk(page.targetId, "once");
  await asked;
  mocks.focused = false;
  expect(await page.request()).toBe(true);
  mocks.sites = { [PAGE]: { location: "block" } };
  expect(await page.request()).toBe(false);
});

it("never asks from a tab out of sight, however recent the click", async () => {
  const page = guest({ shown: false });
  expect(await page.request()).toBe(false);
  expect(page.state()).toBe("refused");
});

it("leaves the Mac's own question for a page in front", async () => {
  mocks.sites = { [PAGE]: { location: "allow" } };
  mocks.system = "not-asked";
  mocks.focused = false;
  const page = guest({ clicked: false });
  expect(await page.request()).toBe(false);
  expect(page.state()).toBe("refused");
  expect(mocks.system).toBe("not-asked");
  mocks.focused = true;
  expect(await page.request()).toBe(true);
});

it("never asks again for a site told never, and takes back what it had", async () => {
  const page = guest();
  const asked = page.request();
  answerLocationAsk(page.targetId, "once");
  await asked;
  setSiteLocation(page.targetId, "block");
  expect(hasLocation(page.contents)).toBe(false);
  expect(await page.request()).toBe(false);
  expect(page.state()).toBe("blocked");
});

it("refuses a waiting page the person leaves, and asks the next site afresh", async () => {
  const page = guest();
  const asked = page.request();
  page.goTo("https://other.example.com/");
  expect(await asked).toBe(false);
  expect(page.state()).toBeUndefined();
  expect(hasLocation(page.contents)).toBe(false);
});

it("asks again on a site the person left and came back to", async () => {
  const page = guest();
  const asked = page.request();
  answerLocationAsk(page.targetId, "once");
  await asked;
  page.goTo("https://other.example.com/");
  page.goTo(`${PAGE}/near-me`);
  void page.request();
  expect(page.state()).toBe("asking");
});

it("refuses an ask put away, and asks on the page's next try", async () => {
  const page = guest();
  const asked = page.request();
  answerLocationAsk(page.targetId, "dismiss");
  expect(await asked).toBe(false);
  expect(page.state()).toBeUndefined();
  void page.request();
  expect(page.state()).toBe("asking");
});

it.each(["denied", "unsupported"])(
  "says the Mac is what refused when it answers %s",
  async (system) => {
    mocks.system = system;
    const page = guest();
    const asked = page.request();
    answerLocationAsk(page.targetId, "always");
    expect(await asked).toBe(false);
    expect(page.state()).toBe("system");
  },
);

it("refuses without asking on Linux, where nothing can find the location", async () => {
  onPlatform("linux");
  const page = guest();
  expect(await page.request()).toBe(false);
  expect(page.state()).toBeUndefined();
});
