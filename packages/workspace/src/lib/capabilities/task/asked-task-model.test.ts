import { beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../../schemas/chat-id";
import { NO_MODELS } from "../../../test/helpers/no-models";
import { type ModelAccess } from "../../model-access/model-access";

const chatModel = vi.fn();
const defaultModelHere = vi.fn();
const defaultModelURI = vi.fn();

vi.mock(import("./model-choice"), () => ({ chatModel }));
vi.mock(import("../../chat/turns-elsewhere"), async (importOriginal) => ({
  ...(await importOriginal()),
  defaultModelHere,
}));
const { askedTaskModel } = await import("./fork");

const models: ModelAccess = { ...NO_MODELS, defaultModelURI };
const chatId = "2026-12-20-asked-task-abcd" as ChatId;

describe("askedTaskModel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("runs on the chat's model where this computer has it", async () => {
    chatModel.mockResolvedValue({ model: "chat model", modelURI: "chat-uri" });
    await expect(askedTaskModel(models, chatId)).resolves.toEqual({
      model: "chat model",
      modelURI: "chat-uri",
    });
  });

  it("runs on this computer's default model when the chat's provider is only on the asking computer", async () => {
    chatModel.mockRejectedValue(
      new Error("new: model x: Provider config for y not found"),
    );
    defaultModelURI.mockResolvedValue("default-uri");
    defaultModelHere.mockResolvedValue("default model");
    await expect(askedTaskModel(models, chatId)).resolves.toEqual({
      model: "default model",
      modelURI: "default-uri",
    });
  });

  it("fails when this computer has no model either", async () => {
    chatModel.mockRejectedValue(new Error("no provider"));
    defaultModelURI.mockResolvedValue(undefined);
    defaultModelHere.mockResolvedValue(undefined);
    await expect(askedTaskModel(models, chatId)).rejects.toThrow(/no model/);
  });
});
