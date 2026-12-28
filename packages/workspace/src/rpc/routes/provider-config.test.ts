import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AIProviderConfigIdSchema,
  KEYS_NOT_SAVABLE,
} from "@instrument-org/shared";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  disabledConnectionIds,
  keyConnections,
  loadProviderConnections,
} from "../../lib/model-access/provider-connections";
import { type KeyFileRead } from "../../types";
import { type WorkspaceRPCContext } from "../base";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { createMockServices } from "../../test/helpers/mock-services";
import { providerConfig } from "./provider-config";
import { spyOnReports } from "../../test/helpers/report-spy";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "../../lib/model-access/model-access";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/schemas";

const mocks = vi.hoisted(() => ({
  forgetMediaModelsOf: vi.fn(() => Promise.resolve()),
  grokPlanSwitchedOnHere: vi.fn(() => Promise.resolve()),
  setDefaultModel: vi.fn(() => Promise.resolve(true)),
  verifyAPIKey: vi.fn(),
}));

vi.mock(import("../../lib/apps/x-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  grokPlanSwitchedOnHere: mocks.grokPlanSwitchedOnHere,
}));
vi.mock(
  import("../../lib/model-access/default-model"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    setDefaultModel: mocks.setDefaultModel,
  }),
);
vi.mock(
  import("../../lib/model-access/media-model"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    forgetMediaModelsOf: mocks.forgetMediaModelsOf,
  }),
);
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  verifyAPIKey: mocks.verifyAPIKey,
}));

const key = (
  id: string,
  type: AIGatewayProviderConfig.Type["type"] = "openai",
) => ({
  apiKey: "key",
  cacheIdentifier: id,
  id: AIProviderConfigIdSchema.parse(id),
  type,
});
const grokAccount = { ...key("g1", "grok-account"), apiKey: "token" };

/** Main's sealing of the providers file, as text kept in memory. */
const file = {
  canSave: true,
  saved: () => Promise.resolve({ saved: true }),
  text: undefined as string | undefined,
};

const keyFiles: NonNullable<ModelAccess["keyFiles"]> = {
  canSave: () => Promise.resolve(file.canSave),
  read: (): Promise<KeyFileRead> =>
    Promise.resolve(
      file.text === undefined
        ? { kind: "none" }
        : { json: file.text, kind: "read" },
    ),
  write: (_name, json) => {
    file.text = json;
    return file.saved();
  },
};

// The workspace itself is never reached on these paths.
const context = {
  services: createMockServices({
    apps: createMemoryAppsConfig(),
    models: {
      ...NO_MODELS,
      allAIProviderConfigs: () => [grokAccount, ...keyConnections()],
      getAIProviderConfigs: () =>
        [grokAccount, ...keyConnections()].filter(
          ({ id }) => !disabledConnectionIds().has(id),
        ),
      keyFiles,
    },
  }),
} as WorkspaceRPCContext;

/** The keys as main last sealed them. */
const sealed = () =>
  (JSON.parse(file.text ?? "{}") as { providers?: unknown[] }).providers;

async function saved(...providers: unknown[]) {
  file.text = JSON.stringify({ disabled: [], providers });
  await loadProviderConnections(keyFiles);
}

beforeEach(async () => {
  vi.clearAllMocks();
  file.canSave = true;
  file.saved = () => Promise.resolve({ saved: true });
  await saved(key("k1"));
});

describe("providerConfig.setEnabled", () => {
  it("tells X a Grok plan is back once a Grok account is turned on", async () => {
    await call(
      providerConfig.setEnabled,
      { enabled: true, id: grokAccount.id },
      { context },
    );
    expect(mocks.grokPlanSwitchedOnHere).toHaveBeenCalledOnce();
  });

  it("turns the account on all the same where telling X fails, and reports it", async () => {
    const reports = spyOnReports();
    await call(
      providerConfig.setEnabled,
      { enabled: false, id: grokAccount.id },
      { context },
    );
    const full = new Error("The disk is full");
    mocks.grokPlanSwitchedOnHere.mockRejectedValueOnce(full);

    await call(
      providerConfig.setEnabled,
      { enabled: true, id: grokAccount.id },
      { context },
    );

    expect([...disabledConnectionIds()]).toEqual([]);
    expect(reports.mock.calls).toEqual([
      [expect.objectContaining({ cause: full }), { area: "auth" }],
    ]);
  });

  it("tells X nothing for another provider, or a Grok account turned off", async () => {
    await call(
      providerConfig.setEnabled,
      { enabled: true, id: AIProviderConfigIdSchema.parse("k1") },
      { context },
    );
    await call(
      providerConfig.setEnabled,
      { enabled: false, id: grokAccount.id },
      { context },
    );
    expect(mocks.grokPlanSwitchedOnHere).not.toHaveBeenCalled();
    expect([...disabledConnectionIds()]).toEqual(["g1"]);
  });
});

describe("providerConfig.remove", () => {
  it("clears an image and a video model on the connection removed", async () => {
    await saved(key("k1"), key("k2"));
    await call(
      providerConfig.remove,
      { id: AIProviderConfigIdSchema.parse("k1") },
      { context },
    );
    expect(sealed()).toEqual([key("k2")]);
    expect(mocks.forgetMediaModelsOf).toHaveBeenCalledWith(
      context.services.models,
      key("k1"),
    );
  });
});

describe("providerConfig.create", () => {
  it("refuses a key there is no keyring to save, saying so, and stores nothing", async () => {
    file.canSave = false;
    await expect(
      call(
        providerConfig.create,
        { config: { apiKey: "sk-test", type: "openai" }, skipValidation: true },
        { context },
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: KEYS_NOT_SAVABLE });
    expect(sealed()).toEqual([key("k1")]);
  });
});

describe("a key the computer didn't keep", () => {
  const create = () =>
    call(
      providerConfig.create,
      { config: { apiKey: "sk-test", type: "x-ai" }, skipValidation: true },
      { context },
    );
  const update = () =>
    call(
      providerConfig.update,
      { displayName: "Home", id: AIProviderConfigIdSchema.parse("k1") },
      { context },
    );
  const remove = () =>
    call(
      providerConfig.remove,
      { id: AIProviderConfigIdSchema.parse("k1") },
      { context },
    );

  it.each([
    ["added", create],
    ["renamed", update],
    ["removed", remove],
  ])("says so when it is %s", async (_did, change) => {
    file.saved = () => Promise.resolve({ saved: false });
    await expect(change()).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: KEYS_NOT_SAVABLE,
    });
  });
});

describe("providerConfig.create while the list changes", () => {
  it("keeps a removal made while the new key was being checked", async () => {
    await saved(key("k1"), key("k2"));
    mocks.verifyAPIKey.mockImplementation(async () => {
      await call(
        providerConfig.remove,
        { id: AIProviderConfigIdSchema.parse("k1") },
        { context },
      );
      return { ok: true };
    });

    const { id } = await call(
      providerConfig.create,
      { config: { apiKey: "sk-new", displayName: "New", type: "openai" } },
      { context },
    );

    expect(sealed()).toEqual([
      expect.objectContaining({ id: "k2" }),
      expect.objectContaining({ id }),
    ]);
  });
});

describe("providerConfig.update", () => {
  const work = { ...key("k1"), apiKey: "sk-old", displayName: "Work" };

  beforeEach(async () => {
    await saved(work);
  });

  it("replaces a key in place once the provider accepts it", async () => {
    mocks.verifyAPIKey.mockResolvedValue({ ok: true });
    await call(
      providerConfig.update,
      { apiKey: " sk-new ", displayName: "Work", id: work.id },
      { context },
    );
    expect(mocks.verifyAPIKey).toHaveBeenCalledWith({
      ...work,
      apiKey: "sk-new",
    });
    expect(sealed()).toEqual([{ ...work, apiKey: "sk-new" }]);
  });

  it("keeps the old key when the provider refuses the new one", async () => {
    mocks.verifyAPIKey.mockResolvedValue({
      error: new Error("Unable to verify OpenAI API key"),
      ok: false,
    });
    await expect(
      call(
        providerConfig.update,
        { apiKey: "sk-bad", displayName: "Work", id: work.id },
        { context },
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(sealed()).toEqual([work]);
  });

  it("renames without touching the key", async () => {
    await call(
      providerConfig.update,
      { displayName: "Home", id: work.id },
      { context },
    );
    expect(mocks.verifyAPIKey).not.toHaveBeenCalled();
    expect(sealed()).toEqual([{ ...work, displayName: "Home" }]);
  });
});

describe("providerConfig.list", () => {
  it("shows no key for a provider added without one", async () => {
    await saved({
      apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
      baseURL: "http://127.0.0.1:8080/v1",
      cacheIdentifier: "cache-c1",
      id: "c1",
      type: "openai-compatible",
    });
    const [listed] = await call(providerConfig.list, undefined, { context });
    expect(listed?.maskedApiKey).toBe("");
  });
});
