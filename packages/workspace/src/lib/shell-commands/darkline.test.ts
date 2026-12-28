import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { createDarklineCommand } from "./darkline";

vi.mock("execa");

const mockCtx = createCommandContext({
  cwd: "/Users/sam/chat",
  env: new Map<string, string>(),
  fs: new InMemoryFs(),
  stdin: EMPTY_BYTES,
});

describe("darkline", () => {
  const command = createDarklineCommand(
    createMockChatConfig(ChatIdSchema.parse("test")).chatId,
  );

  afterEach(() => {
    vi.resetAllMocks();
  });

  it.each([[["update"]], [["-q", "update", "--check"]]])(
    "refuses %j, which would replace the app's own copy",
    async (args) => {
      const { execa } = await import("execa");
      const result = await command.execute(args, mockCtx);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("'darkline update' is not allowed");
      expect(vi.mocked(execa)).not.toHaveBeenCalled();
    },
  );

  it.each([
    [["print", "a.pdf", "--printer", "Office"]],
    [["print", "a.pdf", "--printer=Office"]],
    [["print", "--default-printer", "a.pdf"]],
  ])(
    "refuses %j, which would print with nobody pressing Print",
    async (args) => {
      const { execa } = await import("execa");
      const result = await command.execute(args, mockCtx);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("instrument printers print");
      expect(vi.mocked(execa)).not.toHaveBeenCalled();
    },
  );

  it.each([[["info", "update"]], [["print", "a.pdf", "-o", "b.pdf"]]])(
    "runs %j",
    async (args) => {
      const { execa } = await import("execa");
      vi.mocked(execa).mockResolvedValueOnce({ all: "", exitCode: 0 } as never);
      await command.execute(args, mockCtx);

      expect(vi.mocked(execa)).toHaveBeenCalledOnce();
    },
  );
});
