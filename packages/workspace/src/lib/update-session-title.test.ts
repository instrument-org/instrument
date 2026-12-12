import { errAsync, okAsync } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type Session } from "../schemas/session";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { TypedError } from "./errors";
import { updateSessionTitle } from "./update-session-title";
import { getWorkspaceConfig } from "./workspace-config";

vi.mock("./chat-reads", () => ({ ChatReads: { session: vi.fn() } }));
vi.mock("./chat-writes", () => ({ ChatWrites: { setting: vi.fn() } }));

const mockGetSession = vi.mocked(ChatReads.session);
const mockSetting = vi.mocked(ChatWrites.setting);

const chatId = createMockChatConfigForDir("/tmp/instrument-test-task");
const sessionId = StoreId.newSessionId();

function storedSession(title: string): Session.Type {
  return { createdAt: new Date(0), id: sessionId, title };
}

describe("updateSessionTitle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetting.mockReturnValue(okAsync(undefined));
  });

  it("replaces when the stored title still matches expectedCurrentTitle", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("Fix login bug")));

    await expect(
      updateSessionTitle({
        expectedCurrentTitle: "Fix login bug",
        sessionId,
        chatId,
        title: "Login bug fix",
      }),
    ).resolves.toBe(true);

    expect(mockSetting).toHaveBeenCalledWith(chatId, sessionId, {
      field: "title",
      value: { auto: true, text: "Login bug fix" },
    });
  });

  it("cuts a title the model wrote long to the length its folder is named under", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("Untitled chat")));

    await expect(
      updateSessionTitle({
        sessionId,
        chatId,
        title:
          "A very long title about dishwashers that runs on and on past what a folder name may hold",
      }),
    ).resolves.toBe(true);

    expect(mockSetting).toHaveBeenCalledWith(chatId, sessionId, {
      field: "title",
      value: {
        auto: true,
        text: "A very long title about dishwashers that runs on and on past what a folder name",
      },
    });
  });

  it("skips when the user renamed while generation was in flight", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("My cool app")));

    await expect(
      updateSessionTitle({
        expectedCurrentTitle: "Fix login bug",
        sessionId,
        chatId,
        title: "Login bug fix",
      }),
    ).resolves.toBe(false);

    expect(mockSetting).not.toHaveBeenCalled();
  });

  it("replaces an untitled session's title when no expected title is given", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("Untitled chat")));

    await expect(
      updateSessionTitle({ sessionId, chatId, title: "Weather inquiry" }),
    ).resolves.toBe(true);

    expect(mockSetting).toHaveBeenCalled();
  });

  it("keeps a titled session's title when no expected title is given", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("User title")));

    await expect(
      updateSessionTitle({ sessionId, chatId, title: "Weather inquiry" }),
    ).resolves.toBe(false);

    expect(mockSetting).not.toHaveBeenCalled();
  });

  it("returns false and captures the error when the save fails", async () => {
    mockGetSession.mockReturnValue(okAsync(storedSession("Fix login bug")));
    mockSetting.mockReturnValue(errAsync(new TypedError.Storage("disk full")));
    const captureException = vi
      .spyOn(getWorkspaceConfig(), "captureException")
      .mockReturnValue(undefined);

    await expect(
      updateSessionTitle({
        expectedCurrentTitle: "Fix login bug",
        sessionId,
        chatId,
        title: "Login bug fix",
      }),
    ).resolves.toBe(false);

    expect(captureException).toHaveBeenCalled();
  });
});
