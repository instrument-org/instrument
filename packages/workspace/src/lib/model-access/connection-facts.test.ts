import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { afterEach, beforeEach, expect, it } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type KeyFileName, type WorkspaceConfig } from "../../types";
import { loadModelPicks, modelPicks } from "../settings/model-picks";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { loadChatGPTAccounts } from "./chatgpt-account";
import { connectionFacts } from "./connection-facts";
import { loadGrokAccounts } from "./grok-account";
import { loadProviderConnections } from "./provider-connections";

const account = (id: string, addedAt: number) => ({
  accessToken: "token-secret",
  addedAt,
  clientId: "client-1",
  email: `${id}@example.com`,
  expiresAt: Date.now() + 86_400_000,
  id,
  refreshToken: "refresh-secret",
  scopes: ["openid", "chatgpt.tokens.use.direct"],
  subject: id,
});
/** An account whose session ended, as its file keeps it. */
const ended = (id: string, addedAt: number) => {
  const { accessToken: _, refreshToken: __, ...rest } = account(id, addedAt);
  return rest;
};

function load(files: Partial<Record<KeyFileName, unknown>>) {
  const keyFiles: NonNullable<WorkspaceConfig["keyFiles"]> = {
    canSave: () => Promise.resolve(true),
    read: (name) =>
      Promise.resolve(
        files[name] === undefined
          ? { kind: "none" }
          : { json: JSON.stringify(files[name]), kind: "read" },
      ),
    write: () => Promise.resolve({ saved: true }),
  };
  return Promise.all([
    loadProviderConnections(keyFiles),
    loadChatGPTAccounts({ keyFiles }),
    loadGrokAccounts({ keyFiles }),
  ]);
}

const dir = withTempDir("connection-facts");
const previous = getWorkspaceConfig();
beforeEach(async () => {
  setWorkspaceConfig({
    ...previous,
    workspaceMachineDir: AbsolutePathSchema.parse(dir.path),
  });
  await loadModelPicks(getWorkspaceConfig());
});
afterEach(async () => {
  modelPicks().stop();
  setWorkspaceConfig(previous);
  await load({});
});

it("tells of the keys and accounts with no key or token, those off, and those signed out", async () => {
  await load({
    "chatgpt-account": {
      registrations: { home: account("home", 1), work: ended("work", 2) },
    },
    "grok-account": { registrations: { x: ended("x", 3) } },
    providers: {
      disabled: ["key-1"],
      providers: [
        {
          apiKey: "key-secret",
          cacheIdentifier: "c",
          id: "key-1",
          type: "openrouter",
        },
      ],
    },
  });
  const facts = connectionFacts();

  expect(JSON.stringify(facts)).not.toContain("secret");
  expect(facts).toMatchObject({
    accounts: [{ id: "home", type: "chatgpt-account" }],
    disabled: ["key-1"],
    keys: [{ id: "key-1", type: "openrouter" }],
    people: [
      { providerConfigId: "home", signedIn: true },
      { providerConfigId: "work", signedIn: false },
      { providerConfigId: "x", signedIn: false },
    ],
  });
  // Named where another of its type stands beside it.
  expect(facts.signedOut).toEqual([
    { id: "work", label: "work@example.com", type: "chatgpt-account" },
    { id: "x", type: "grok-account" },
  ]);
});

it("says which connection new chats run on, main's own included", async () => {
  expect(connectionFacts().newChatsRunOn).toBeUndefined();
  await modelPicks().change("chat-model", () => ({
    app: {
      model: AIGatewayModelURI.fromModel({
        author: "anthropic",
        canonicalId: AIGatewayModel.CanonicalIdSchema.parse("claude-opus-5.5"),
        params: {
          provider: "claude-account",
          providerConfigId: AIProviderConfigIdSchema.parse("claude-account"),
        },
      }),
    },
  }));

  expect(connectionFacts().newChatsRunOn).toEqual({
    id: "claude-account",
    model: "Claude Opus 5.5",
  });
});
