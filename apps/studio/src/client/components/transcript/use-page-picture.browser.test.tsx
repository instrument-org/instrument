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
  useKeptPagePicture,
  useShownPage,
  useTakePagePictures,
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
  guest: null as null | {
    on: (event: string, change: () => void) => () => void;
    webContentsId: number;
  },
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

/** A page card: the name of the page it shows, then its picture's. */
function Card({ page = ONE, title = page }: { page?: string; title?: string }) {
  useTakePagePictures({
    page,
    tab: TAB,
    targetId: BrowserTargetIdSchema.parse(TAB),
  });
  const shown = useShownPage<{
    pictureOf: string;
    title?: string;
    url: string;
  }>({ pictureOf: TAB, ...(title && { title }), url: page });
  return (
    <output>{`${shown?.page.title ?? ""} ${nameOf(shown?.picture)}`}</output>
  );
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

describe("a page card's pictures", () => {
  const THREE = "https://three.example/";

  it("takes one once the guest is ready, with nothing else happening in the page", async () => {
    rpc.read.mockResolvedValue([]);
    rpc.capture.mockResolvedValue(pictured("first", 1));
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card />);
    await vi.advanceTimersByTimeAsync(300);
    await expect
      .element(view.getByRole("status"))
      .toHaveTextContent(`${ONE} first`);
  });

  it("keeps one taken while the kept one was still being read", async () => {
    const kept = deferred<Kept[]>();
    rpc.read.mockReturnValue(kept.promise);
    rpc.capture.mockResolvedValue(pictured("taken", 2));
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card />);
    await vi.advanceTimersByTimeAsync(300);
    await expect.poll(() => rpc.capture.mock.calls.length).toBe(1);
    kept.resolve([pictured("kept", 1)]);
    await expect
      .element(view.getByRole("status"))
      .toHaveTextContent(`${ONE} taken`);
  });

  it("asks again soon for one that could not be taken, a few times", async () => {
    rpc.read.mockResolvedValue([]);
    rpc.capture.mockResolvedValue(null);
    pool.guest = GUEST;
    await renderInBrowser(<Card />);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rpc.capture).toHaveBeenCalledTimes(6);
  });

  it("takes them two seconds apart through a page that keeps changing, and one of how it ends", async () => {
    rpc.read.mockResolvedValue([]);
    const taken: number[] = [];
    rpc.capture.mockImplementation(() => {
      taken.push(performance.now());
      return Promise.resolve(pictured("page", taken.length));
    });
    const changes = new Set<() => void>();
    pool.guest = {
      on: (_event: string, change: () => void) => {
        changes.add(change);
        return () => changes.delete(change);
      },
      webContentsId: 7,
    };
    await renderInBrowser(<Card />);
    for (let at = 0; at < 6000; at += 100) {
      for (const change of changes) {
        change();
      }
      await vi.advanceTimersByTimeAsync(100);
    }
    const lastChange = performance.now() - 100;
    await vi.advanceTimersByTimeAsync(5000);
    const gaps = taken.slice(1).map((at, index) => at - (taken[index] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1999);
    expect(Math.max(...gaps)).toBeLessThan(2800);
    expect(taken.at(-1)).toBeGreaterThan(lastChange);
  });

  it("keeps the last page's name and picture up until there is a picture to follow it", async () => {
    rpc.read.mockResolvedValue([pictured("one", 1)]);
    const second = deferred<Kept | null>();
    rpc.capture.mockReturnValue(second.promise);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card page={ONE} />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    await view.rerender(<Card page={TWO} />);
    await vi.advanceTimersByTimeAsync(3000);
    // Has what the time brought drawn, which the check could otherwise be ahead of.
    await view.rerender(<Card page={TWO} />);
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    // The tab has left the page by the time its picture comes.
    await view.rerender(<Card page={THREE} />);
    second.resolve(pictured("two", 2, TWO));
    await expect.element(card).toHaveTextContent(`${TWO} two`);
  });

  it("keeps a page's name as the tab loads it again", async () => {
    rpc.read.mockResolvedValue([pictured("again", 1)]);
    rpc.capture.mockResolvedValue(null);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} again`);
    await view.rerender(<Card title="" />);
    await expect.element(card).toHaveTextContent(`${ONE} again`);
  });

  it("lets go of a picture thrown away", async () => {
    const cleared = pictured("cleared", 1);
    rpc.read.mockResolvedValue([cleared]);
    rpc.capture.mockResolvedValue(null);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} cleared`);
    dropPictures(view.store, [cleared.url]);
    await expect.element(card).toHaveTextContent(`${ONE} none`);
  });

  it("goes on to a page whose picture is long in coming", async () => {
    rpc.read.mockResolvedValue([pictured("one", 1)]);
    rpc.capture.mockResolvedValue(null);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card page={ONE} />);
    const card = view.getByRole("status");
    await expect.element(card).toHaveTextContent(`${ONE} one`);
    await view.rerender(<Card page={TWO} />);
    await vi.advanceTimersByTimeAsync(4100);
    await expect.element(card).toHaveTextContent(`${TWO} none`);
  });

  it("asks nothing more once the card is gone", async () => {
    rpc.read.mockResolvedValue([]);
    const first = deferred<Kept | null>();
    rpc.capture.mockReturnValueOnce(first.promise);
    pool.guest = GUEST;
    const view = await renderInBrowser(<Card />);
    await vi.advanceTimersByTimeAsync(300);
    await expect.poll(() => rpc.capture.mock.calls.length).toBe(1);
    await view.unmount();
    first.resolve(null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rpc.capture).toHaveBeenCalledTimes(1);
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
