import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceAppsConfig } from "../../types";
import { NO_MODELS } from "../../test/helpers/no-models";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { otherAppsOfService } from "../apps/service-siblings";
import { loadApp } from "../apps/store";
import { chatAskStates } from "./asks";
import { untilPageFinished } from "./watch-handed-page";
import { siteSignInFinished } from "./watch-site-sign-in";

vi.mock("./asks", () => ({
  chatAskStates: vi.fn(),
  thisDevice: () => "dev_1",
}));
vi.mock("./watch-handed-page", () => ({ untilPageFinished: vi.fn() }));
vi.mock("../apps/service-siblings", () => ({
  otherAppsOfService: vi.fn(),
  serviceOfApp: () => "corner-mail",
}));
vi.mock("../apps/store", () => ({ loadApp: vi.fn() }));

const CHAT = ChatIdSchema.parse("2026-12-29-mail");

let apps: WorkspaceAppsConfig;
let cards = 0;

/** A card of its own for each test, since a sign-in is watched once. */
const cardIs = (
  row: object = {},
  { askId = `ask_${cards}`, device = "dev_1", live = true } = {},
) => {
  // Cast: only what the watch reads of an ask.
  vi.mocked(chatAskStates).mockResolvedValue([
    {
      ask: {
        apps: [{ slug: "mail", standing: "waiting", ...row }],
        device,
        id: askId,
        kind: "sign-in",
      },
      live,
    },
  ] as unknown as Awaited<ReturnType<typeof chatAskStates>>);
};

const appIs = (type: string) => {
  vi.mocked(loadApp).mockResolvedValue({
    isErr: () => false,
    value: { manifest: { type }, name: "Corner Mail", slug: "mail" },
  } as unknown as Awaited<ReturnType<typeof loadApp>>);
};

const tab = StoreId.newTabId();
const finished = (at = tab) =>
  siteSignInFinished(
    {
      apps,
      browser: { ...createStubBrowserConfig(), pageStanding: vi.fn() },
      models: NO_MODELS,
    },
    { chatId: CHAT, slug: "mail", tab: at },
  );

beforeEach(() => {
  vi.clearAllMocks();
  apps = createMemoryAppsConfig();
  cards += 1;
  cardIs();
  appIs("web");
  vi.mocked(otherAppsOfService).mockResolvedValue([]);
  vi.mocked(untilPageFinished).mockResolvedValue(true);
});

describe("siteSignInFinished", () => {
  it("asks for the app's sign-in, and says once the page shows it", async () => {
    await expect(finished()).resolves.toBe(true);
    expect(vi.mocked(untilPageFinished).mock.calls[0]?.[0].asked).toEqual({
      reason: "So the assistant can work in Corner Mail for them.",
      title: "Sign in to Corner Mail",
    });
  });

  it("watches a tab once for a card, so its looks are not given twice", async () => {
    vi.mocked(untilPageFinished).mockResolvedValue(false);
    await finished();
    await finished();
    expect(untilPageFinished).toHaveBeenCalledOnce();
    await finished(StoreId.newTabId());
    expect(untilPageFinished).toHaveBeenCalledTimes(2);
  });

  it("says nothing of a card answered while the page was looked at", async () => {
    vi.mocked(untilPageFinished).mockImplementationOnce(async ({ isUp }) => {
      expect(await isUp()).toBe(true);
      cardIs({ standing: "connected" });
      expect(await isUp()).toBe(false);
      return true;
    });
    await expect(finished()).resolves.toBe(false);
  });

  it.each<[string, () => Promise<void> | void]>([
    ["a row for another account", () => cardIs({ another: true })],
    ["a row for a Grok plan", () => cardIs({ plan: "grok" })],
    ["another computer's card", () => cardIs({}, { device: "dev_2" })],
    ["a card moved past", () => cardIs({}, { live: false })],
    ["an app that connects directly", () => appIs("mcp")],
    [
      "a service signed in to here as someone else",
      async () => {
        vi.mocked(otherAppsOfService).mockResolvedValue([
          { slug: "mail-work" },
        ] as Awaited<ReturnType<typeof otherAppsOfService>>);
        await apps.connections.change("mail-work", () => ({
          status: "connected",
          updatedAt: 1,
        }));
      },
    ],
  ])("never watches %s", async (_, arrange) => {
    await arrange();
    await expect(finished()).resolves.toBe(false);
    expect(untilPageFinished).not.toHaveBeenCalled();
  });
});
