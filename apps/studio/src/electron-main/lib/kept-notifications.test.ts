import { type KeptNotification } from "@/electron-main/stores/workspace/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A Mac, as far as its notifications go: what the store holds, what Notification Center lists. */
const mac = vi.hoisted(() => ({
  active: false,
  /** The objects each look at Notification Center answered, newest last. */
  answered: [] as { id: string; press: (event: string, at?: number) => void }[],
  kept: [] as unknown[],
  listed: new Set<string>(),
  posted: [] as string[],
}));

vi.mock("electron", () => ({
  app: { isActive: () => mac.active },
  Notification: {
    getHistory: () =>
      Promise.resolve(
        [...mac.listed].map((id) => {
          const heard = new Map<string, (event: object) => void>();
          mac.answered.push({
            id,
            press: (event, actionIndex) => heard.get(event)?.({ actionIndex }),
          });
          return {
            id,
            once: (event: string, listener: (event: object) => void) =>
              heard.set(event, listener),
          };
        }),
      ),
    remove: (ids: string[]) => {
      for (const id of ids) {
        mac.listed.delete(id);
      }
    },
  },
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { scope: () => ({ warn: () => undefined }) },
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  readKeptNotifications: () => mac.kept,
  writeKeptNotifications: (kept: unknown[]) => {
    mac.kept = kept;
  },
}));
vi.mock("./mac-native", () => ({
  postQuietNotification: ({ id }: { id: string }) => {
    mac.posted.push(id);
    mac.listed.add(id);
    return Promise.resolve(true);
  },
}));

const note = (id: string, change: Partial<KeptNotification> = {}) => ({
  body: "Done.",
  chat: `chat-${id}`,
  id,
  needsYou: false,
  run: false,
  title: "Flights",
  ...change,
});

/** The app started again: nothing of the last run is in memory. */
async function launch() {
  vi.resetModules();
  const kept = await import("./kept-notifications");
  const clicked: string[] = [];
  const pressed: number[] = [];
  /** Puts one up as Electron does. */
  const show = (one: KeptNotification) => {
    mac.listed.add(one.id);
    return kept.noteNotificationUp(one, {
      action: (index) => pressed.push(index),
      click: () => clicked.push(one.id),
    });
  };
  const putBack = (
    stands: (one: KeptNotification) => Promise<boolean> = () =>
      Promise.resolve(true),
  ) => kept.putNotificationsBack({ show, stands });
  return { ...kept, clicked, pressed, putBack, show };
}

const keptIds = () => mac.kept.map((one) => (one as KeptNotification).id); // the store's fake holds unknown

beforeEach(() => {
  vi.stubGlobal("process", { ...process, platform: "darwin" });
  Object.assign(mac, {
    active: false,
    answered: [],
    kept: [],
    listed: new Set(),
    posted: [],
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the notifications a quit keeps", () => {
  it("are those still up, without one answered or one cleared from Notification Center", async () => {
    const app = await launch();
    app.show(note("up"));
    app.show(note("cleared"));
    app.show(note("answered"))();
    mac.listed.delete("cleared");

    await app.keepNotificationsForQuit();
    expect(keptIds()).toEqual(["up"]);
  });

  it("include those not put back yet, and take down those that were, which Electron leaves", async () => {
    mac.kept = [note("back"), note("waits")];
    const app = await launch();
    await app.putBack((one) => {
      mac.active = one.id === "waits";
      return Promise.resolve(true);
    });
    expect([...mac.listed]).toEqual(["back"]);

    await app.keepNotificationsForQuit();
    expect(keptIds()).toEqual(["waits", "back"]);
    expect([...mac.listed]).toEqual([]);
  });
});

describe("the notifications a launch puts back", () => {
  it("are the ones that still stand, once", async () => {
    mac.kept = [note("read"), note("unread")];
    const app = await launch();
    const stands = (one: KeptNotification) =>
      Promise.resolve(one.id === "unread");
    await app.putBack(stands);
    await app.putBack(stands);

    expect(mac.posted).toEqual(["unread"]);
    expect(mac.kept).toEqual([]);
  });

  it("wait while the app is active, and where what stands can't be read", async () => {
    mac.kept = [note("a")];
    const app = await launch();
    mac.active = true;
    await app.putBack();
    mac.active = false;
    await app.putBack(() => Promise.reject(new Error("no workspace")));
    expect(mac.posted).toEqual([]);

    await app.putBack();
    expect(mac.posted).toEqual(["a"]);
  });

  it("leave out a scheduled run's once a newer run of the chat has its own", async () => {
    mac.kept = [note("old", { chat: "daily", run: true })];
    const app = await launch();
    mac.active = true;
    await app.putBack();
    app.show(note("new", { chat: "daily", run: true }));
    mac.active = false;
    await app.putBack();
    expect(mac.posted).toEqual([]);
  });

  it("answer a click, as does a live one that listing made another object of", async () => {
    mac.kept = [note("back")];
    const app = await launch();
    app.show(note("live"));
    await app.putBack();

    for (const listed of mac.answered) {
      listed.press("click");
    }
    mac.answered.find(({ id }) => id === "live")?.press("action", 1);
    expect(app.clicked.toSorted()).toEqual(["back", "live"]);
    expect(app.pressed).toEqual([1]);
  });
});

it("keeps and puts back nothing off macOS", async () => {
  vi.stubGlobal("process", { ...process, platform: "win32" });
  mac.kept = [note("a")];
  const app = await launch();
  await app.putBack();
  app.show(note("b"));
  await app.keepNotificationsForQuit();
  expect(mac.posted).toEqual([]);
  expect(keptIds()).toEqual(["a"]);
});
