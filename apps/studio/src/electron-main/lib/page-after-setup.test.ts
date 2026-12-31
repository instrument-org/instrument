import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "ya6tnpqt7fxk";
const TOKEN = "utnqurf734voi3sb";
const CODE = "k7f2m4qx5t";

const GUIDE = `<title>Repot a fern</title>
<script type="application/json" id="instrument-page">{"kind":"guide","id":"repot-a-fern"}</script>
<section data-step="pot"><h2>Pick a pot</h2></section>
<section data-step="soil"><h2>Add soil</h2></section>`;

const main = vi.hoisted(() => ({
  fetchHostedPage: vi.fn<(id: string) => Promise<unknown>>(),
  kept: undefined as unknown,
  lookup: vi.fn<(url: string) => Promise<Response>>(),
  lost: undefined as object | undefined,
  placed: false,
  stillAsks: true,
  up: true,
}));

vi.mock("electron", () => ({
  app: { isPackaged: false },
  nativeImage: {},
  net: {
    fetch: (url: string) =>
      url.endsWith("preview.png")
        ? Promise.resolve(new Response(null, { status: 404 }))
        : main.lookup(url),
  },
}));
vi.mock("./electron-logger", () => ({
  logger: { scope: () => ({ info: vi.fn(), warn: vi.fn() }) },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => ({
    get: () => main.kept,
    // As a file keeps it.
    set: (_: string, value: unknown) => {
      main.kept = JSON.parse(JSON.stringify(value));
    },
  }),
}));
vi.mock("./setup-state", () => ({
  isSetupUp: () => main.up,
  setupStillAsks: () => main.stillAsks,
}));
vi.mock("./workspace-run", () => ({
  getWorkspaceRun: () =>
    main.placed ? { kind: "placed" } : { kind: "unplaced", lost: main.lost },
}));
vi.mock("./hosted-page", async (original) => ({
  ...(await original<typeof import("./hosted-page")>()),
  fetchHostedPage: main.fetchHostedPage,
}));

/** The module as a launch of the app finds it. */
async function launch() {
  vi.resetModules();
  const module = await import("./page-after-setup");
  // Loaded ahead, since fake timers do not wait for a module to load.
  await import("../browser-view/guide-steps");
  const opened = vi.fn<(page: { id: string }) => void>();
  module.startPageAfterSetup(opened);
  await vi.advanceTimersByTimeAsync(0);
  return { ...module, opened };
}

const page = (html = GUIDE) => ({ body: new TextEncoder().encode(html) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("INSTRUMENT_DOWNLOAD_NAME", `Instrument-${CODE}.dmg`);
  vi.stubEnv("INSTRUMENT_DOWNLOAD_LOOKUP", undefined);
  main.kept = undefined;
  main.lost = undefined;
  main.placed = false;
  main.stillAsks = true;
  main.up = true;
  main.fetchHostedPage.mockReset().mockResolvedValue(page());
  main.lookup.mockReset().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        kind: "page",
        label: `repot-a-fern-${ID}`,
        title: "Repot a fern",
        token: TOKEN,
      }),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the page a download was started on", () => {
  it("is shown while setup is up and opens once, when it is down", async () => {
    const { openPageAfterSetup, opened, readPageAfterSetup } = await launch();
    expect(main.lookup).toHaveBeenCalledWith(
      `https://share.instrument.page/downloads/${CODE}`,
    );
    expect(main.fetchHostedPage).toHaveBeenCalledWith(ID, { token: TOKEN });
    expect(readPageAfterSetup()).toEqual({
      guide: { steps: 2 },
      picture: null,
      title: "Repot a fern",
    });

    openPageAfterSetup();
    expect(opened).not.toHaveBeenCalled();

    main.up = false;
    openPageAfterSetup();
    openPageAfterSetup();
    expect(opened).toHaveBeenCalledOnce();
    expect(opened.mock.calls[0]?.[0]).toMatchObject({ id: ID, token: TOKEN });
    expect(main.kept).toEqual({ nameRead: true });
  });

  it("is still held after a restart during setup, with nothing read or looked up again", async () => {
    await launch();
    main.placed = true;
    const { readPageAfterSetup } = await launch();
    expect(readPageAfterSetup()?.title).toBe("Repot a fern");
    expect(main.lookup).toHaveBeenCalledOnce();
  });

  it.each([
    ["a workspace is there", () => (main.placed = true)],
    ["its folder went missing", () => (main.lost = {})],
    ["the name was read before", () => (main.kept = { nameRead: true })],
    ["setup is finished", () => (main.stillAsks = false)],
  ])("is not looked for where %s", async (_, given) => {
    given();
    const { readPageAfterSetup } = await launch();
    expect(main.lookup).not.toHaveBeenCalled();
    expect(readPageAfterSetup()).toBeNull();
  });

  it("is let go for good where the code stands for nothing", async () => {
    main.lookup.mockResolvedValue(new Response(null, { status: 404 }));
    await launch();
    expect(main.kept).toEqual({ nameRead: true });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(main.lookup).toHaveBeenCalledOnce();
  });

  it.each([
    ["a kind this build does not know", { kind: "chat" }],
    ["an address for a label", { label: "example.com/a" }],
    ["a token no page has", { token: "../../elsewhere" }],
  ])("is none for an answer with %s", async (_, wrong) => {
    main.lookup.mockResolvedValue(
      Response.json({
        kind: "page",
        label: ID,
        title: "Repot a fern",
        token: TOKEN,
        ...wrong,
      }),
    );
    const { readPageAfterSetup } = await launch();
    expect(readPageAfterSetup()).toBeNull();
    expect(main.fetchHostedPage).not.toHaveBeenCalled();
  });

  it("is tried again while setup is up when the website could not be reached", async () => {
    main.lookup.mockRejectedValueOnce(new Error("offline"));
    const { readPageAfterSetup } = await launch();
    expect(readPageAfterSetup()).toBeNull();
    expect(main.kept).toEqual({ code: CODE, nameRead: true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(readPageAfterSetup()?.title).toBe("Repot a fern");
  });
});

describe("a link that arrives during setup", () => {
  beforeEach(() => {
    vi.stubEnv("INSTRUMENT_DOWNLOAD_NAME", undefined);
  });

  it("is held, the same page again with it, and a second page left to open as links do", async () => {
    const { holdPageForSetup, openPageAfterSetup, opened, readPageAfterSetup } =
      await launch();
    const [first, again, other] = await Promise.all([
      holdPageForSetup({ id: ID, token: TOKEN }),
      holdPageForSetup({ id: ID, token: TOKEN }),
      holdPageForSetup({ id: "aaaaaaaaaaaa", token: TOKEN }),
    ]);
    expect([first, again, other]).toEqual([true, true, false]);
    expect(await holdPageForSetup({ id: ID, token: TOKEN })).toBe(true);
    expect(await holdPageForSetup({ id: "aaaaaaaaaaaa", token: TOKEN })).toBe(
      false,
    );
    expect(main.fetchHostedPage).toHaveBeenCalledOnce();
    expect(readPageAfterSetup()?.guide).toEqual({ steps: 2 });
    main.up = false;
    openPageAfterSetup();
    expect(opened).toHaveBeenCalledOnce();
  });

  it("is left to open as links do when its page cannot be had, or setup went down on the way", async () => {
    main.fetchHostedPage.mockResolvedValueOnce({ failed: "answered 404" });
    const { holdPageForSetup } = await launch();
    expect(await holdPageForSetup({ id: ID, token: TOKEN })).toBe(false);
    main.fetchHostedPage.mockImplementationOnce(() => {
      main.up = false;
      return Promise.resolve(page());
    });
    expect(await holdPageForSetup({ id: ID, token: TOKEN })).toBe(false);
  });

  it("shows a page that is no guide by its title alone", async () => {
    main.fetchHostedPage.mockResolvedValue(page("<title>Fern notes</title>"));
    const { holdPageForSetup, readPageAfterSetup } = await launch();
    await holdPageForSetup({ id: ID, token: TOKEN });
    expect(readPageAfterSetup()).toEqual({
      guide: null,
      picture: null,
      title: "Fern notes",
    });
  });
});
