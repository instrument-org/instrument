import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway/schemas";
import { call } from "@orpc/server";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { recordAction } from "../../lib/actions/log";
import { loadModelPicks, modelPicks } from "../../lib/settings/model-picks";
import { closeHeldStores } from "../../lib/synced-store/held-stores";
import { workspacePlaces } from "../../lib/workspace-places";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type WorkspaceRPCContext } from "../base";
import { imageModels, models, videoModels } from "./models";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";
import { usePlaces } from "../../test/helpers/use-places";

vi.mock(import("../../lib/actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: vi.fn(() => true),
}));

const GPT = AIGatewayModelURI.Schema.parse(
  "openai/gpt-5.5?provider=openai&providerConfigId=key",
);
const HIGH = ModelChoiceSchema.parse({
  effort: "high",
  model: "gpt-5.5",
  provider: "openai",
});

const root = withTempDir("default-model-routes");
let controller: AbortController;
const context = (): WorkspaceRPCContext => ({
  hasStarted: true,
  services: createMockServices({ models: NO_MODELS }),
});
const set = (input: {
  choice?: typeof HIGH;
  keepsChoice?: boolean;
  modelURI: typeof GPT;
}) => call(models.setDefaultModelURI, input, { context: context() });

beforeEach(async () => {
  vi.mocked(recordAction).mockClear();
  controller = new AbortController();
  const at = (name: string) => path.join(root.path, name);
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(at("workspace")),
    userDataDir: AbsolutePathSchema.parse(at("user-data")),
    workspaceMachineDir: AbsolutePathSchema.parse(at("machine")),
  });
  await loadModelPicks(workspacePlaces());
});

afterEach(async () => {
  controller.abort();
  modelPicks().stop();
  await closeHeldStores();
});

it("keeps what was chosen for the default where only the model is picked again", async () => {
  await set({ choice: HIGH, modelURI: GPT });
  await set({ keepsChoice: true, modelURI: GPT });
  expect(modelPicks().inUse("chat-model")?.choice).toEqual(HIGH);

  await set({ modelURI: GPT });
  expect(modelPicks().inUse("chat-model")?.choice).toBeUndefined();
});

it("saves a pick and what was chosen for it, tells a window, and records only a save of another model", async () => {
  const live = await call(models.live.defaultModelChoice, undefined, {
    context: context(),
    signal: controller.signal,
  });
  expect((await live.next()).value).toBeUndefined();

  expect(await set({ modelURI: GPT })).toEqual({ changed: true });
  expect(await set({ choice: HIGH, modelURI: GPT })).toEqual({
    changed: false,
  });
  expect((await live.next()).value).toEqual(HIGH);
  expect(recordAction).toHaveBeenCalledExactlyOnceWith({
    kind: "setting",
    name: "Default model",
    value: "openai/gpt-5.5 via OpenAI",
  });
});

it("says a pick that did not save was not saved, and records none", async () => {
  // A file where the workspace's folder goes, so nothing is written under it.
  fs.writeFileSync(workspacePlaces().rootDir, "");
  fs.writeFileSync(workspacePlaces().workspaceMachineDir, "");
  await expect(set({ modelURI: GPT })).rejects.toMatchObject({
    code: "STORAGE_ERROR",
    message: "The default model was not saved",
  });
  expect(recordAction).not.toHaveBeenCalled();
});

it.each([
  { kind: "Image model", routes: imageModels },
  { kind: "Video model", routes: videoModels },
])(
  "saves a pick of the $kind, tells a window, and records only one that changed it",
  async ({ kind, routes }) => {
    const live = await call(routes.live.modelURI, undefined, {
      context: context(),
      signal: controller.signal,
    });
    expect((await live.next()).value).toBeUndefined();
    const pick = () =>
      call(routes.setModelURI, { modelURI: GPT }, { context: context() });

    expect(await pick()).toEqual({ changed: true });
    expect((await live.next()).value).toBe(GPT);
    expect(await pick()).toEqual({ changed: false });
    expect(recordAction).toHaveBeenCalledExactlyOnceWith({
      kind: "setting",
      name: kind,
      value: "openai/gpt-5.5 via OpenAI",
    });
  },
);
