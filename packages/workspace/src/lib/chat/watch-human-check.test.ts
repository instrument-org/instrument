import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { chatAskStates } from "./asks";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { closePageCard } from "./drive-asks";
import { closeOnceCheckPasses } from "./watch-human-check";

const humanCheckPassed = vi.fn<() => Promise<boolean>>();

vi.mock("./asks", () => ({ chatAskStates: vi.fn() }));
vi.mock("./drive-asks", () => ({ closePageCard: vi.fn() }));

const CHAT = ChatIdSchema.parse("2026-12-23-check");
const ASK = { id: "ask_1", kind: "permission" };

const chat = {
  browser: { ...createStubBrowserConfig(), humanCheckPassed },
  chatId: CHAT,
  tabHost: {},
};

const watch = () =>
  closeOnceCheckPasses(
    { ...chat, askId: ASK.id },
    browserTargetOf(StoreId.newTabId()),
    { documentId: 1, url: "https://example.com/" },
  );

const cardIsUp = (live: boolean) => {
  // Cast: only what the watch reads of an ask.
  vi.mocked(chatAskStates).mockResolvedValue([
    { ask: ASK, live },
  ] as unknown as Awaited<ReturnType<typeof chatAskStates>>);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("closeOnceCheckPasses", () => {
  it("closes the card when the check has passed, through a look that failed", async () => {
    cardIsUp(true);
    humanCheckPassed
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("The guest went away"))
      .mockResolvedValue(true);
    const watching = watch();
    await vi.advanceTimersByTimeAsync(2000);
    expect(closePageCard).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    await watching;
    expect(closePageCard).toHaveBeenCalledExactlyOnceWith(chat, ASK, {
      checkPassed: true,
    });
  });

  it("stops once the person has answered the card", async () => {
    cardIsUp(false);
    const watching = watch();
    await vi.advanceTimersByTimeAsync(1000);
    await watching;

    expect(humanCheckPassed).not.toHaveBeenCalled();
    expect(closePageCard).not.toHaveBeenCalled();
  });
});
