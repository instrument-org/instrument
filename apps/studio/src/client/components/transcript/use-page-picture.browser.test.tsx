import { renderInBrowser } from "@/tests/render-browser";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pagePictureKey, tabPictureKey } from "@/shared/tab-pictures";
import {
  dropPictures,
  type TabPicture,
  tabPicturesAtom,
} from "../window/tab-pictures";
import {
  useHeldPage,
  useKeptPagePicture,
  usePagePicture,
} from "./use-page-picture";

type Kept = Omit<TabPicture, "ratio"> & { key: string };

// The main process's two answers, each settled by the test when it likes.
const rpc = vi.hoisted(() => ({
  capture:
    vi.fn<
      (input: { key: string; webContentsId: number }) => Promise<Kept | null>
    >(),
  read: vi.fn<() => Promise<Kept[]>>(),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    tabPictures: { read: { call: rpc.read }, takePage: { call: rpc.capture } },
  }),
}));

// The window's guest for the tab, there or not as the test says.
const pool = vi.hoisted(() => ({
  guest: null as null | { on: () => () => void; webContentsId: number },
}));
vi.mock("@/client/lib/browser-pool", () => ({ getGuest: () => pool.guest }));
vi.mock("@/client/hooks/use-browser-targets", () => ({
  useBrowserTargets: () => new Set(["tab_01M6Y425TKVX7ETRAJ07DGTRNP"]),
  useGuest: () => pool.guest,
}));
// When an agent last worked in the page, moved by the test.
const activity = vi.hoisted(() => ({
  lastAt: undefined as number | undefined,
}));
vi.mock("@/client/hooks/use-target-agent-activity", () => ({
  useTargetAgentLastAt: () => activity.lastAt,
}));

const TAB = "tab_01M6Y425TKVX7ETRAJ07DGTRNP";
const ONE = "https://one.example/";
const TWO = "https://two.example/";
/** A picture that loads, told from others by its name, which the tests read off the card. */
const pictured = (name: string, at: number, shows = ONE): Kept => ({
  at,
  key: pagePictureKey(TAB),
  shows,
  url: `data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAACAkQBADs=#${name}`,
});
const nameOf = (url: string | undefined) => url?.split("#").at(-1) ?? "none";
const GUEST = { on: () => () => undefined, webContentsId: 7 };

function Picture({ page = ONE }: { page?: string }) {
  const url = usePagePicture({
    at: page,
    page,
    tab: TAB,
    targetId: BrowserTargetIdSchema.parse(TAB),
  });
  return <output>{nameOf(url)}</output>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Fake time for the hook's settle and retry delays, still running on its own
// so the query's and the poll's zero-delay timers fire.
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  activity.lastAt = undefined;
  pool.guest = null;
  rpc.capture.mockReset();
  rpc.read.mockReset();
});

describe("usePagePicture", () => {
  it("takes a picture once the guest is ready, with nothing else happening in the page", async () => {
    rpc.read.mockResolvedValue([]);
    rpc.capture.mockResolvedValue(pictured("first", 1));
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture />);
    await vi.advanceTimersByTimeAsync(500);
    await expect.element(view.getByRole("status")).toHaveTextContent("first");
  });

  it("keeps a picture taken while the kept one was still being read", async () => {
    const kept = deferred<Kept[]>();
    rpc.read.mockReturnValue(kept.promise);
    rpc.capture.mockResolvedValue(pictured("taken", 2));
    activity.lastAt = 1;
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture />);
    await vi.advanceTimersByTimeAsync(500);
    await expect
      .poll(() => rpc.capture.mock.calls.length)
      .toBeGreaterThanOrEqual(1);
    kept.resolve([pictured("kept", 1)]);
    await expect.element(view.getByRole("status")).toHaveTextContent("taken");
  });

  it("shows an older picture that worked when a newer one fails", async () => {
    rpc.read.mockResolvedValue([]);
    const older = deferred<Kept | null>();
    rpc.capture.mockReturnValueOnce(older.promise).mockResolvedValue(null);
    activity.lastAt = 1;
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture />);
    await vi.advanceTimersByTimeAsync(500);
    await expect
      .poll(() => rpc.capture.mock.calls.length)
      .toBeGreaterThanOrEqual(1);
    // Another agent command asks again while the first is on its way, and that one fails.
    activity.lastAt = 2;
    await view.rerender(<Picture />);
    await vi.advanceTimersByTimeAsync(1000);
    await expect
      .poll(() => rpc.capture.mock.calls.length)
      .toBeGreaterThanOrEqual(2);
    older.resolve(pictured("older", 1));
    await expect.element(view.getByRole("status")).toHaveTextContent("older");
  });

  it("asks again while no picture could be taken", async () => {
    rpc.read.mockResolvedValue([]);
    rpc.capture
      .mockResolvedValueOnce(null)
      .mockResolvedValue(pictured("second", 2));
    // No agent command, so only the retry asks a second time.
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture />);
    await vi.advanceTimersByTimeAsync(500);
    await expect
      .poll(() => rpc.capture.mock.calls.length)
      .toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(2000);
    await expect.element(view.getByRole("status")).toHaveTextContent("second");
    expect(rpc.capture).toHaveBeenCalledTimes(2);
  });

  it("shows no picture of the page the tab has left until one of its new page arrives", async () => {
    rpc.read.mockResolvedValue([pictured("one", 1)]);
    const second = deferred<Kept | null>();
    rpc.capture.mockReturnValue(second.promise);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture page={`${ONE}#top`} />);
    await expect.element(view.getByRole("status")).toHaveTextContent("one");
    await view.rerender(<Picture page={TWO} />);
    await expect.element(view.getByRole("status")).toHaveTextContent("none");
    await vi.advanceTimersByTimeAsync(500);
    await expect.poll(() => rpc.capture.mock.calls.length).toBeGreaterThan(0);
    second.resolve(pictured("two", 2, TWO));
    await expect.element(view.getByRole("status")).toHaveTextContent("two");
  });

  it("asks nothing more once the card is gone", async () => {
    rpc.read.mockResolvedValue([]);
    const first = deferred<Kept | null>();
    rpc.capture.mockReturnValueOnce(first.promise);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Picture />);
    await vi.advanceTimersByTimeAsync(500);
    await expect
      .poll(() => rpc.capture.mock.calls.length)
      .toBeGreaterThanOrEqual(1);
    await view.unmount();
    first.resolve(null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rpc.capture).toHaveBeenCalledTimes(1);
  });
});

describe("useHeldPage", () => {
  function Card({ page }: { page: string }) {
    const held = useHeldPage({ pictureOf: TAB, title: page, url: page });
    const url = usePagePicture({
      at: page,
      page: held?.url,
      tab: TAB,
      targetId: BrowserTargetIdSchema.parse(TAB),
    });
    return <output>{`${held?.title ?? ""} ${nameOf(url)}`}</output>;
  }

  it("keeps the last page's name and picture through pages gone before theirs is taken", async () => {
    rpc.read.mockResolvedValue([pictured("one", 1)]);
    const third = deferred<Kept | null>();
    rpc.capture.mockReturnValue(third.promise);
    pool.guest = GUEST;
    const THREE = "https://three.example/";
    const view = await renderInBrowser(<Card page={ONE} />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    await view.rerender(<Card page={TWO} />);
    await vi.advanceTimersByTimeAsync(2000);
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    // Each page has the whole wait to itself.
    await view.rerender(<Card page={THREE} />);
    await vi.advanceTimersByTimeAsync(2000);
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    third.resolve(pictured("three", 2, THREE));
    await expect.element(card).toHaveTextContent(`${THREE} three`);
  });

  it("goes on to a page whose picture is long in coming", async () => {
    rpc.read.mockResolvedValue([pictured("one", 1)]);
    rpc.capture.mockResolvedValue(null);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card page={ONE} />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    await view.rerender(<Card page={TWO} />);
    await vi.advanceTimersByTimeAsync(3100);
    await expect.element(card).toHaveTextContent(`${TWO} none`);
  });
});

describe("useKeptPagePicture", () => {
  const PAGE = "https://desk.example/signin#/start";

  function Kept() {
    const url = useKeptPagePicture({
      id: TAB,
      kind: "page",
      openedAt: 1,
      url: PAGE,
    });
    return <output>{nameOf(url)}</output>;
  }

  it("shows the picture the chat's work left of the page, across a restart", async () => {
    rpc.read.mockResolvedValue([pictured("kept", 1, PAGE)]);
    const view = await renderInBrowser(<Kept />);
    await expect.element(view.getByRole("status")).toHaveTextContent("kept");
    expect(rpc.read).toHaveBeenCalledWith({
      wanted: [{ key: pagePictureKey(TAB), shows: PAGE }],
    });
  });

  it("falls back to the picture of the tab from when it was up, not one of another address", async () => {
    rpc.read.mockResolvedValue([]);
    const { getByRole, store } = await renderInBrowser(<Kept />);
    const elsewhere = pictured(
      "other",
      1,
      "https://desk.example/signin#/other",
    );
    const hold = (key: string, picture: Kept) => {
      store.set(
        tabPicturesAtom,
        (held) => new Map([...held, [key, { ...picture, ratio: 1 }]]),
      );
    };
    hold(pagePictureKey(TAB), elsewhere);
    await expect.element(getByRole("status")).toHaveTextContent("none");
    hold(tabPictureKey(TAB), pictured("seen", 1, PAGE));
    await expect.element(getByRole("status")).toHaveTextContent("seen");
  });

  it("lets go of a picture thrown away, and takes in none that was still loading", async () => {
    const picture = pictured("gone", 1, PAGE);
    const read = deferred<Kept[]>();
    rpc.read.mockReturnValue(read.promise);
    const { getByRole, store } = await renderInBrowser(<Kept />);
    dropPictures(store, [picture.url]);
    const other = pictured("left", 1, PAGE);
    read.resolve([picture, { ...other, key: tabPictureKey(TAB) }]);
    await expect.element(getByRole("status")).toHaveTextContent("left");
    expect(store.get(tabPicturesAtom).has(pagePictureKey(TAB))).toBe(false);
    dropPictures(store, [other.url]);
    await expect.element(getByRole("status")).toHaveTextContent("none");
  });
});
