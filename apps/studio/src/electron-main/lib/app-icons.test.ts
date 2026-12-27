import {
  accountPictureUrl,
  directoryIconUrl,
  macAppIconUrl,
  ownAppIconUrl,
  publicPictureUrl,
} from "@instrument-org/shared/app-icon";
import { pictureVersion } from "@instrument-org/workspace/electron";
import { beforeEach, expect, it, vi } from "vitest";

interface Picture {
  bytes: Uint8Array;
  fileName: "icon.png" | "icon.svg";
}

const mocks = vi.hoisted(() => ({
  /** The picture the workspace has of an app or account, by its slug; none while its process is down. */
  asked: vi.fn<(slug: string) => Promise<Picture | undefined>>(),
  fetch: vi.fn(),
  /** What a launch before this one kept, and this one keeps. */
  kept: new Map<string, null | string>(),
  macApps: new Map<string, string>(),
}));

vi.mock("electron", () => ({ net: { fetch: mocks.fetch } }));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ warn: vi.fn() }),
}));
vi.mock("./app-protocol", () => ({
  storeFileOpenIcon: (base64: string) =>
    Promise.resolve(`stored:${Buffer.from(base64, "base64").toString()}`),
  storeFileOpenSvgIcon: (bytes: Buffer) =>
    Promise.resolve(`stored:${bytes.toString()}`),
}));
vi.mock("./file-open-target", () => ({
  APP_ICON_SIZE: 64,
  getMacAppIconUrl: (bundleId: string) =>
    Promise.resolve(mocks.macApps.get(bundleId) ?? null),
}));
vi.mock("./file-open-target/cache-store", () => ({
  getIcons: (keys: string[]) =>
    Promise.resolve(
      new Map(
        keys.flatMap((key) => {
          const value = mocks.kept.get(key);
          return value ? [[key, { isStale: false, value }]] : [];
        }),
      ),
    ),
  setIcon: (key: string, value: string) => {
    mocks.kept.set(key, value);
    return Promise.resolve();
  },
}));
vi.mock("./workspace-host-client", () => ({
  againOnNextRun: (call: () => unknown) => call(),
  hostClient: () => ({
    internal: {
      apps: {
        accountPicture: ({ slug }: { slug: string }) => mocks.asked(slug),
      },
      appStore: {
        findAppIcon: ({ slug }: { slug: string }) => mocks.asked(slug),
      },
    },
  }),
}));

const picture = (text: string): Picture => ({
  bytes: Buffer.from(text),
  fileName: "icon.svg",
});
const ONE = picture("one");
const directory = directoryIconUrl("tracker.svg");
const macApp = macAppIconUrl({
  bundleId: "com.example.tracker",
  or: directory,
  style: "Dark",
});
const own = (of: Picture) =>
  ownAppIconUrl({ or: macApp, slug: "tracker", version: pictureVersion(of) });

/** `drawnFrom` as a launch of its own has it. */
async function launch() {
  vi.resetModules();
  return (await import("./app-icons")).drawnFrom;
}

beforeEach(() => {
  mocks.asked.mockReset().mockResolvedValue(undefined);
  mocks.fetch.mockReset();
  mocks.kept.clear();
  mocks.macApps.clear();
});

it("draws an app's own icon, else its Mac app's, else the directory's", async () => {
  const drawnFrom = await launch();
  expect(await drawnFrom(own(ONE))).toBe(directory);

  mocks.macApps.set("com.example.tracker", "app:mac");
  expect(await drawnFrom(own(ONE))).toBe("app:mac");

  // Asked again, since the workspace had none the last time.
  mocks.asked.mockResolvedValue(ONE);
  expect(await drawnFrom(own(ONE))).toBe("stored:one");
});

it("draws nothing for an address with no icon and none to stand in", async () => {
  const drawnFrom = await launch();
  expect(
    await drawnFrom(ownAppIconUrl({ slug: "tracker", version: "gone" })),
  ).toBeUndefined();
  expect(await drawnFrom("app://chat/index.html")).toBeUndefined();
});

it("keeps an app's own icon across launches, drawn while the workspace is down", async () => {
  mocks.asked.mockResolvedValue(ONE);
  await (
    await launch()
  )(own(ONE));

  mocks.asked.mockRejectedValue(new Error("The workspace's process ended."));
  const drawnFrom = await launch();
  expect(await drawnFrom(own(ONE))).toBe("stored:one");
  // One it never drew falls to the next until the workspace answers.
  expect(await drawnFrom(own(picture("two")))).toBe(directory);
});

it("keeps under a version only the icon it names", async () => {
  // The app got another since the list named this one.
  mocks.asked.mockResolvedValue(picture("two"));
  await (
    await launch()
  )(own(ONE));

  expect([...mocks.kept]).toEqual([]);
});

it("draws the picture kept for an account, and one a service shows over https alone", async () => {
  mocks.asked.mockResolvedValue(ONE);
  mocks.fetch.mockResolvedValue(
    new Response("face", { headers: { "content-type": "image/png" } }),
  );
  const drawnFrom = await launch();
  expect(
    await drawnFrom(
      accountPictureUrl({ slug: "tracker", version: pictureVersion(ONE) }),
    ),
  ).toBe("stored:one");
  for (let draw = 0; draw < 2; draw += 1) {
    expect(
      await drawnFrom(publicPictureUrl("https://pictures.example.com/sam")),
    ).toBe("stored:face");
  }
  expect(
    await drawnFrom(publicPictureUrl("http://pictures.example.com/sam")),
  ).toBeUndefined();
  expect(mocks.fetch).toHaveBeenCalledOnce();
});
