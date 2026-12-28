import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { createFfmpegCommand } from "./ffmpeg";
import { chatLayout } from "../../test/helpers/chat-layout";

vi.mock("execa");

const mockCtx = createCommandContext({
  cwd: "/Users/sam/chat",
  env: new Map<string, string>(),
  fs: new InMemoryFs(),
  stdin: EMPTY_BYTES,
});

async function mockExeca() {
  const { execa } = await import("execa");
  vi.mocked(execa).mockResolvedValueOnce({ all: "", exitCode: 0 } as never);
  return execa;
}

describe("ffmpegCommand", () => {
  const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"));
  const command = createFfmpegCommand(chatId, chatLayout(chatId));

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("forwards piped bytes so a pipe:0 input reads them", async () => {
    const execa = await mockExeca();
    const data = "fake media bytes";

    await command.execute(["-i", "pipe:0", "output/out.mp4"], {
      ...mockCtx,
      stdin: encodeUtf8ToBytes(data),
    });

    expect(vi.mocked(execa)).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(["-i", "pipe:0"]),
      expect.objectContaining({ input: Buffer.from(data) }),
    );
  });

  it("ignores stdin when nothing is piped", async () => {
    const execa = await mockExeca();

    await command.execute(
      ["-i", "attachments/in.mp4", "output/out.mp4"],
      mockCtx,
    );

    expect(vi.mocked(execa)).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Array),
      expect.objectContaining({ stdin: "ignore" }),
    );
  });

  it("disables interactive stdin and the banner ahead of the caller's arguments", async () => {
    const execa = await mockExeca();

    await command.execute(["-version"], mockCtx);

    expect(vi.mocked(execa)).toHaveBeenCalledWith(
      expect.any(String),
      ["-nostdin", "-hide_banner", "-version"],
      expect.anything(),
    );
  });
});
