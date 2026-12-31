import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { NO_MODELS } from "../../test/helpers/no-models";
import { usePlaces } from "../../test/helpers/use-places";
import { AbsolutePathSchema } from "../../schemas/paths";
import { readDeviceConnections } from "../records/device-connections-file";
import { writeDeviceFile } from "../records/device-file";
import { newDeviceId } from "../records/device-id";
import { loadClaudeUsage } from "./claude-usage";
import { type ModelAccess } from "./model-access";

const uriOf = (connection: string) =>
  AIGatewayModelURI.Schema.parse(
    `anthropic/sonnet?provider=claude-account&providerConfigId=${connection}`,
  );

vi.mock(import("./default-model"), async (importOriginal) => ({
  ...(await importOriginal()),
  effectiveDefaultModelURI: () => Promise.resolve(uriOf("claude-account-2")),
}));
vi.mock(import("./chatgpt-account"), async (importOriginal) => ({
  ...(await importOriginal()),
  signedOutChatGPTAccounts: () => [
    {
      id: AIProviderConfigIdSchema.parse("chatgpt-account"),
      type: "chatgpt-account" as const,
    },
  ],
}));
vi.mock(import("./grok-account"), async (importOriginal) => ({
  ...(await importOriginal()),
  signedOutGrokAccounts: () => [],
}));

const { startDeviceConnections } = await import("./device-connections");

const HERE = newDeviceId();
const model = (connection: string) =>
  AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: "sonnet",
    features: ["inputText", "outputText", "tools"],
    name: "Sonnet",
    params: { provider: "claude-account", providerConfigId: connection },
    providerId: "sonnet",
    providerName: "Claude account",
    tags: [],
    uri: uriOf(connection),
  });

let devicesDir: string;
let signedIn: { displayName: string; id: string }[];
let accounts: { id: string; kind: string; label: string }[];

const access: ModelAccess = {
  ...NO_MODELS,
  accountFingerprints: () => ({ "claude-account": "sams" }),
  claudeAccount: {
    isRead: () => true,
    status: () => Promise.resolve({ accounts, kind: "signed-in" }),
    statusKnown: () => Promise.resolve(),
    usage: (id) =>
      Promise.resolve({
        windows: [
          {
            label: "Weekly",
            resetsAt: undefined,
            used: id === "claude-account" ? 12.4 : 88.9,
          },
        ],
      }),
  },
  getAIProviderConfigs: () =>
    signedIn.map((account) => ({
      ...account,
      apiKey: "sk-secret",
      cacheIdentifier: account.id,
      type: "claude-account",
    })) as never,
  modelCache: {
    read: (id) => (id === "claude-account-3" ? undefined : [model(id)]),
    write: () => undefined,
  },
};

beforeEach(async () => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "device-connections-"));
  usePlaces({
    workspaceMachineDir: AbsolutePathSchema.parse(devicesDir),
  });
  await loadClaudeUsage();
  signedIn = [
    { displayName: "sam@example.com", id: "claude-account" },
    { displayName: "sam@work.example", id: "claude-account-2" },
    { displayName: "sam@new.example", id: "claude-account-3" },
  ];
  accounts = signedIn.map(({ displayName, id }) => ({
    id,
    kind: "signed-in",
    label: displayName,
  }));
});
afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

it("lists the accounts that list models with their usage, then the ones signed out, and never a key", async () => {
  for (const [device, name] of [
    [HERE, "Studio"],
    [newDeviceId(), "Laptop"],
  ] as const) {
    await writeDeviceFile({
      device,
      devicesDir,
      file: { name, platform: "darwin" },
    });
  }
  startDeviceConnections(access, { deviceId: HERE, devicesDir, settleMs: 0 });
  const readAt = expect.any(String) as string;
  await vi.waitFor(async () => {
    expect(await readDeviceConnections({ device: HERE, devicesDir })).toEqual([
      {
        account: "sams",
        id: "claude-account",
        name: "sam@example.com",
        provider: "claude-account",
        usage: { readAt, windows: [{ label: "Weekly", used: 12 }] },
      },
      {
        default: true,
        id: "claude-account-2",
        name: "sam@work.example",
        provider: "claude-account",
        usage: { readAt, windows: [{ label: "Weekly", used: 88 }] },
      },
      {
        id: "chatgpt-account",
        name: "ChatGPT account",
        provider: "chatgpt-account",
        signedOut: true,
      },
    ]);
  });

  // The first account's session ends.
  signedIn = signedIn.slice(1);
  accounts = accounts.map((account) =>
    account.id === "claude-account"
      ? { ...account, kind: "signed-out" }
      : account,
  );
  publisher.publish("models.changed", null);
  await vi.waitFor(async () => {
    expect(
      await readDeviceConnections({ device: HERE, devicesDir }),
    ).toContainEqual({
      account: "sams",
      id: "claude-account",
      name: "sam@example.com",
      provider: "claude-account",
      signedOut: true,
    });
  });
  expect(
    fs.readFileSync(path.join(devicesDir, HERE, "connections.json"), "utf8"),
  ).not.toContain("sk-secret");
});
