import { call } from "@orpc/server";
import { expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type WorkspaceRPCContext } from "../base";
import { turnElsewhereRoutes } from "./turn-elsewhere";

const heard = vi.hoisted(() => ({ answered: [] as string[] }));

vi.mock(import("../../lib/chat/wake"), async (importOriginal) => ({
  ...(await importOriginal()),
  answerAsksSoon: (chatId) => {
    heard.answered.push(chatId);
  },
}));

vi.mock(import("../../lib/chat/turns-elsewhere"), async (importOriginal) => ({
  ...(await importOriginal()),
  askTurnAgain: () => Promise.resolve(true),
}));

// The route reads neither the config nor the machine to ask again.
const context = {} as WorkspaceRPCContext;

const id = ChatIdSchema.parse("2026-12-20-label-the-seeds-m3xr");

// No record of this computer's own arrives from elsewhere to have it answered.
it("answers a message asked of this computer again", async () => {
  await call(turnElsewhereRoutes.askAgain, { id }, { context });
  expect(heard.answered).toEqual([id]);
});
