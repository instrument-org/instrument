import { call, os } from "@orpc/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyServedAppCatalog,
  getAppCatalog,
  wayOfApp,
} from "@instrument-org/workspace/apps";

import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";

import { type InitialRPCContext } from "../context";

import { apps } from "./apps";

const mocks = vi.hoisted(() => ({
  /** The apps store, by slug: what each app's setup says and what it is called. */
  apps: new Map<string, { manifest: object; name: string }>(),
  captureServerException: vi.fn(),
  /** Directory entries whose card details throw, by slug. */
  cardThrows: new Set<string>(),
  finishSignInCookies: vi.fn(() => Promise.resolve<object[]>([])),
  openStepsWindow: vi.fn(
    (
      _view: unknown,
      _options: { onClosed?: () => void },
    ): null | { close: () => void } => null,
  ),
  signedInOnSite: vi.fn(() => Promise.resolve()),
  siteSignInFinished: vi.fn(() => Promise.resolve(false)),
  /** Whether the workspace has started, which `hostClient` needs. */
  started: true,
}));

vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({ API_ERROR: {}, NOT_FOUND: {}, UNAUTHORIZED: {} }),
}));
// The in-app browser's cookies, which this test has no browser for.
vi.mock("@/electron-main/browser-view/sign-in-cookies", () => ({
  dropSignInCookies: vi.fn(),
  finishSignInCookies: mocks.finishSignInCookies,
  startSignInCookies: vi.fn(),
}));
// The browser's profile, which opens Electron's session.
vi.mock("@/electron-main/browser-view/browser-sites", () => ({
  usedInBrowser: vi.fn(),
}));
// The app's windows, which a step taken in another app is shown from.
vi.mock("@/electron-main/windows/calling-window", () => ({
  getCallingWindow: vi.fn(() => null),
}));
vi.mock("@/electron-main/windows/foreground", () => ({
  focusAppWindow: vi.fn(),
}));
vi.mock("@/electron-main/windows/steps-window", () => ({
  openStepsWindow: mocks.openStepsWindow,
}));
// Opening the other app, which a test never does.
vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  execFile: ((
    _file: string,
    _args: string[],
    done: (error: null, output: { stderr: string; stdout: string }) => void,
  ) => {
    done(null, { stderr: "", stdout: "" });
  }) as unknown as typeof import("node:child_process").execFile,
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: mocks.captureServerException,
}));
vi.mock("@instrument-org/workspace/apps", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@instrument-org/workspace/apps")>();
  return {
    ...actual,
    catalogOtherWays: (
      entry: Parameters<typeof actual.catalogOtherWays>[0],
    ) => {
      if (mocks.cardThrows.has(entry.slug)) {
        throw new Error(`${entry.slug} cannot be read`);
      }
      return actual.catalogOtherWays(entry);
    },
  };
});
// The running workspace, which this test has none of: its apps store and
// what it records of a site's sign-in, as main asks for them.
vi.mock("@/electron-main/lib/workspace-host-client", async (importOriginal) => {
  const internal = {
    appStore: {
      loadApp: ({ slug }: { slug: string }) => {
        const app = mocks.apps.get(slug);
        return Promise.resolve(
          app
            ? { app: { ...app, manifestHash: `hash-of-${slug}`, slug } }
            : {
                error: { message: `No app is "${slug}".`, reason: "not-found" },
              },
        );
      },
    },
    apps: {
      signedInOnSite: mocks.signedInOnSite,
      siteSignInFinished: mocks.siteSignInFinished,
    },
  };
  return {
    ...(await importOriginal<object>()),
    hostClient: () => {
      if (!mocks.started) {
        throw new Error("The workspace was asked for before it started");
      }
      return { internal };
    },
  };
});

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

afterEach(() => {
  vi.clearAllMocks();
  mocks.apps.clear();
  mocks.cardThrows.clear();
  mocks.started = true;
});

/** An app in the apps store, as `instrument app new` leaves one. */
function writeApp(
  name: string,
  slug: string,
  manifest: Record<string, unknown>,
) {
  mocks.apps.set(slug, { manifest, name });
  return Promise.resolve();
}

describe("takeStep", () => {
  it.runIf(process.platform === "darwin")(
    "says which step's card of steps is up until the card closes, and closes it when asked",
    async () => {
      const manifest = { command: "obsidian", type: "cli" as const };
      await writeApp("Obsidian", "obsidian", manifest);
      const index =
        wayOfApp("obsidian", manifest, "Obsidian")?.steps.findIndex(
          (step) => step.action !== undefined && "openApp" in step.action,
        ) ?? -1;
      const close = vi.fn();
      mocks.openStepsWindow.mockReturnValueOnce({ close });
      const cards = await call(apps.live.stepsCard, undefined, options);
      expect((await cards.next()).value).toBeNull();

      await call(apps.takeStep, { index, slug: "obsidian" }, options);
      expect((await cards.next()).value).toEqual({ index, slug: "obsidian" });

      await call(apps.closeStepsCard, undefined, options);
      expect(close).toHaveBeenCalledOnce();
      // The card says it closed, as it does however it went.
      mocks.openStepsWindow.mock.calls[0]?.[1].onClosed?.();
      expect((await cards.next()).value).toBeNull();
      await cards.return(undefined);
    },
  );
});

describe("markWebSignedIn", () => {
  it("tells the workspace the other sites a web app's sign-in left cookies on, the app's own left out", async () => {
    // Set up before the directory named Grok's sign-in page.
    await writeApp("Grok", "grok", { type: "web", url: "https://grok.com" });
    mocks.finishSignInCookies.mockResolvedValueOnce([
      { cookies: 7, site: "x.com" },
    ]);

    await call(apps.markWebSignedIn, { slug: "grok" }, options);

    // The directory's home and sign-in page with the app's own site.
    expect(mocks.finishSignInCookies).toHaveBeenCalledWith("grok", [
      "https://grok.com",
      "https://grok.com",
      "https://grok.com/sign-in",
    ]);
    expect(mocks.signedInOnSite).toHaveBeenCalledWith({
      cookieSites: [{ cookies: 7, site: "x.com" }],
      slug: "grok",
    });
  });

  it.each([true, false])(
    "connects an app a chat asked for only once its page looks signed in (%s)",
    async (isFinished) => {
      await writeApp("Grok", "grok", { type: "web", url: "https://grok.com" });
      mocks.siteSignInFinished.mockResolvedValueOnce(isFinished);
      const chatId = ChatIdSchema.parse("2026-12-29-grok");

      await call(
        apps.startWebSignIn,
        { chatId, loadsSignIn: true, slug: "grok", tab: "tab-1" },
        options,
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(mocks.siteSignInFinished).toHaveBeenCalledWith({
        chatId,
        slug: "grok",
        tab: "tab-1",
      });
      expect(mocks.signedInOnSite.mock.calls).toEqual(
        isFinished
          ? [[{ cookieSites: [], looksSignedIn: true, slug: "grok" }]]
          : [],
      );
    },
  );

  it("watches again in the next run when the workspace's process ends under the watch", async () => {
    await writeApp("Grok", "grok", { type: "web", url: "https://grok.com" });
    mocks.siteSignInFinished
      .mockRejectedValueOnce(new LinkClosedError())
      .mockResolvedValueOnce(true);

    await call(
      apps.startWebSignIn,
      {
        chatId: ChatIdSchema.parse("2026-12-29-grok"),
        loadsSignIn: true,
        slug: "grok",
        tab: "tab-1",
      },
      options,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(mocks.signedInOnSite).toHaveBeenCalledOnce();
    expect(mocks.captureServerException).not.toHaveBeenCalled();
  });

  it("reads no cookies for an app that connects directly", async () => {
    await writeApp("Slack", "slack", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.slack.com/mcp",
    });

    await call(apps.markWebSignedIn, { slug: "slack" }, options);

    expect(mocks.signedInOnSite).toHaveBeenCalledWith({
      cookieSites: [],
      slug: "slack",
    });
    expect(mocks.finishSignInCookies).not.toHaveBeenCalled();
  });

  it("refuses an app that is not here", async () => {
    await expect(
      call(apps.markWebSignedIn, { slug: "gone" }, options),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.signedInOnSite).not.toHaveBeenCalled();
  });
});

describe("live.catalog", () => {
  /** The directory as the Apps page first reads it. */
  async function readOnce() {
    const read = await call(apps.live.catalog, undefined, options);
    const { value } = await read.next();
    await read.return(undefined);
    return value as { slug: string }[];
  }

  it("leaves out an entry whose card details throw, reported once", async () => {
    mocks.cardThrows.add("github");
    const slugs = (await readOnce()).map(({ slug }) => slug);
    expect(slugs).not.toContain("github");
    expect(slugs).toContain("linear");
    await readOnce();
    expect(mocks.captureServerException).toHaveBeenCalledOnce();
    expect(mocks.captureServerException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ data: { slug: "github" } }),
    );
  });
});

describe("the directory before the workspace starts", () => {
  it.each(["catalog", "catalogMarks"] as const)(
    "answers %s from main's copy, again when a served copy is used",
    async (route) => {
      mocks.started = false;
      const builtIn = getAppCatalog();
      const read = await call(apps.live[route], undefined, options);
      const first = (await read.next()).value as { slug: string }[];
      expect(first.map(({ slug }) => slug)).toContain("linear");

      const next = read.next();
      const served = (entries: unknown[]) =>
        applyServedAppCatalog({
          entries,
          entriesHash: "served",
          revision: "2999-01-01T00:00:00Z",
        });
      try {
        expect(served(builtIn.filter(({ slug }) => slug === "linear"))).toBe(
          "used",
        );
        const { value } = await next;
        await read.return(undefined);
        expect((value as { slug: string }[]).map(({ slug }) => slug)).toEqual([
          "linear",
        ]);
      } finally {
        served(builtIn);
      }
    },
  );
});

describe("live.catalogMarks", () => {
  it("names an entry whose card details throw", async () => {
    mocks.cardThrows.add("github");
    const read = await call(apps.live.catalogMarks, undefined, options);
    const { value } = await read.next();
    await read.return(undefined);
    expect(value).toContainEqual(
      expect.objectContaining({ name: "GitHub", slug: "github" }),
    );
  });
});
