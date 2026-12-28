import {
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway";
import {
  AIProviderConfigIdSchema,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { spyOnReports } from "../../test/helpers/report-spy";
import { withTempDir } from "../../test/helpers/temp-dir";
import { recordAction } from "../actions/log";
import { loadModelPicks, modelPicks } from "../settings/model-picks";
import { closeHeldStores } from "../synced-store/held-stores";
import { workspacePlaces } from "../workspace-places";
import {
  effectiveMediaModelURI,
  forgetMediaModelsOf,
  mediaModelURIForUse,
  saveMediaModelAsPerson,
} from "./media-model";
import { usePlaces } from "../../test/helpers/use-places";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "./model-access";

vi.mock(import("../actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: vi.fn(() => true),
}));

const KIND = "image-model";
const connection = (
  id: string,
  type: "grok-account" | "instrument",
  displayName?: string,
): AIGatewayProviderConfig.Type => ({
  apiKey: "key",
  cacheIdentifier: id,
  ...(displayName && { displayName }),
  id: AIProviderConfigIdSchema.parse(id),
  type,
});
const GROK_A = connection("grok-a", "grok-account", "a@example.com");
const GROK_B = connection("grok-b", "grok-account", "b@example.com");
const OURS = connection("instrument", "instrument");
const grokImage = (id: string) =>
  AIGatewayModelURI.Schema.parse(
    `x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=${id}`,
  );

const root = withTempDir("media-model");
let connected: AIGatewayProviderConfig.Type[] = [];
const access: ModelAccess = {
  ...NO_MODELS,
  getAIProviderConfigs: () => connected,
};

/** The image model `agent-state.json` has. */
const agentState = () =>
  path.join(
    workspacePlaces().workspaceMachineDir,
    WORKSPACE_MACHINE_ENTRIES.agentState,
  );
const kept = () =>
  (JSON.parse(fs.readFileSync(agentState(), "utf8")) as { imageModel: unknown })
    .imageModel;

beforeEach(async () => {
  vi.mocked(recordAction).mockClear();
  connected = [];
  const at = (name: string) => path.join(root.path, name);
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(at("workspace")),
    userDataDir: AbsolutePathSchema.parse(at("user-data")),
    workspaceMachineDir: AbsolutePathSchema.parse(at("machine")),
  });
  await loadModelPicks(workspacePlaces());
});

afterEach(async () => {
  modelPicks().stop();
  await closeHeldStores();
});

describe("the image model an image is made with, with none set", () => {
  it("is the app's first pick, set once as the app's change", async () => {
    connected = [OURS, GROK_A];
    // Shown before it is needed, and not set for that.
    expect(await effectiveMediaModelURI(access, KIND)).toBe(
      grokImage("grok-a"),
    );
    expect(modelPicks().inUse(KIND)).toBeUndefined();

    const [first, second] = await Promise.all([
      mediaModelURIForUse(access, KIND),
      mediaModelURIForUse(access, KIND),
    ]);
    connected = [OURS];
    expect([first, second, await mediaModelURIForUse(access, KIND)]).toEqual(
      Array.from({ length: 3 }, () => grokImage("grok-a")),
    );
    expect(kept()).toEqual({ app: { model: grokImage("grok-a") } });
    expect(recordAction).toHaveBeenCalledExactlyOnceWith({
      by: "app",
      kind: "setting",
      name: "Image model",
      value: "x-ai/grok-imagine-image-2.0 via Grok",
    });
  });

  it("is used without being set while what this computer keeps can't be read", async () => {
    fs.mkdirSync(path.dirname(agentState()), { recursive: true });
    fs.writeFileSync(agentState(), "{");
    await loadModelPicks(workspacePlaces());
    const reports = spyOnReports();
    connected = [GROK_A];
    expect(await mediaModelURIForUse(access, KIND)).toBe(grokImage("grok-a"));
    expect(fs.readFileSync(agentState(), "utf8")).toBe("{");
    // `settle` says so, rather than each image.
    expect(reports).not.toHaveBeenCalled();
  });

  it("is used and reported where it can't be saved", async () => {
    const reports = spyOnReports();
    // A file where this computer's folder goes, so nothing is written there.
    fs.writeFileSync(workspacePlaces().workspaceMachineDir, "");
    connected = [GROK_A];
    expect(await mediaModelURIForUse(access, KIND)).toBe(grokImage("grok-a"));
    expect(reports).toHaveBeenCalledTimes(1);
    expect(recordAction).not.toHaveBeenCalled();
  });
});

describe("removing a connection", () => {
  const resets = () => {
    const said = vi.fn();
    const stops = [
      publisher.subscribe("imageModel.reset", said),
      publisher.subscribe("videoModel.reset", said),
    ];
    return {
      said,
      stop: () => {
        for (const stop of stops) {
          stop();
        }
      },
    };
  };

  it.each([
    {
      set: () => saveMediaModelAsPerson(KIND, grokImage("grok-a")),
      whose: "the person",
    },
    {
      set: () => {
        connected = [GROK_A];
        return mediaModelURIForUse(access, KIND);
      },
      whose: "the app",
    },
  ])(
    "clears the image model $whose set on it and says what the next image uses, at the next launch too",
    async ({ set }) => {
      await set();
      connected = [OURS, GROK_B];
      const { said, stop } = resets();
      await forgetMediaModelsOf(access, GROK_A);
      stop();

      expect(said.mock.calls).toEqual([
        [
          {
            fallback: {
              connection: "b@example.com",
              model: "Grok Imagine 2.0",
              uri: grokImage("grok-b"),
            },
            removed: { connection: "a@example.com", model: "Grok Imagine 2.0" },
          },
        ],
      ]);
      const picks = await loadModelPicks(workspacePlaces());
      await picks.settle();
      expect(picks.inUse(KIND)).toBeUndefined();
    },
  );

  it("keeps a model on another connection", async () => {
    await saveMediaModelAsPerson(KIND, grokImage("grok-b"));
    const { said, stop } = resets();
    await forgetMediaModelsOf(access, GROK_A);
    stop();
    expect(modelPicks().inUse(KIND)?.model).toBe(grokImage("grok-b"));
    expect(said).not.toHaveBeenCalled();
  });

  it("reports a model it could not clear, which stays", async () => {
    await saveMediaModelAsPerson(KIND, grokImage("grok-a"));
    const reports = spyOnReports();
    vi.spyOn(modelPicks(), "forget").mockRejectedValue(new Error("no space"));
    const { said, stop } = resets();
    await forgetMediaModelsOf(access, GROK_A);
    stop();
    expect(reports).toHaveBeenCalledTimes(1);
    expect(said).not.toHaveBeenCalled();
  });
});
