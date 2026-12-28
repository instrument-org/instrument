import "dotenv/config";
import {
  aiGatewayApp,
  type AIGatewayProviderConfig,
  noopModelCache,
} from "@instrument-org/ai-gateway";

import "./lib/bootstrap-proxy";
import "./lib/define-globals-apply";

import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { call } from "@orpc/server";
import { execa } from "execa";
import path from "node:path";
import readline from "node:readline";
import { ulid } from "ulid";

import { type ChatId } from "../src/client";
import { type ProcessWide } from "../src/lib/config-of-services";
import { workspacePlacesOf } from "../src/lib/workspace-places";
import { servicesOf } from "../src/lib/workspace-services";
import { startWorkspace } from "../src/lib/workspace-host/start-workspace";
import { createMemoryAppsConfig } from "../src/lib/apps/memory-config";
import { defaultTaskName } from "../src/lib/default-task-name";
import { claimWorkFolders } from "../src/lib/work-folders";
import { message as messageRoute } from "../src/rpc/routes/message";
import { type StoreId } from "../src/schemas/store-id";
import { unavailableWebSearchClient } from "../src/schemas/web-search";
import { createStubBrowserConfig } from "../src/test/helpers/mock-chat-config";
import { PERSON_ALLOWS } from "../src/test/helpers/person-allows";
import { startRun } from "../evals/lib/start-run";
import { env } from "./lib/env";
import { newDeviceId } from "../src/lib/records/device-id";
import { installReporter } from "../src/lib/reporter";
import { type WorkspaceRPCContext } from "../src/rpc/base";

const PROVIDER_CONFIGS: AIGatewayProviderConfig.Type[] = [
  {
    apiKey: "ollama",
    cacheIdentifier: "ollama-cache-identifier",
    id: AIProviderConfigIdSchema.parse(ulid()),
    type: "ollama",
  },
];

const providerConfigs: {
  envKey: keyof typeof env;
  type: AIGatewayProviderConfig.Type["type"];
}[] = [
  { envKey: "APP_OPENAI_API_KEY", type: "openai" },
  { envKey: "APP_OPENROUTER_API_KEY", type: "openrouter" },
  { envKey: "APP_ANTHROPIC_API_KEY", type: "anthropic" },
  { envKey: "APP_GOOGLE_API_KEY", type: "google" },
  { envKey: "APP_AI_GATEWAY_API_KEY", type: "vercel" },
  { envKey: "APP_ZAI_API_KEY", type: "z-ai" },
  { envKey: "APP_CEREBRAS_API_KEY", type: "cerebras" },
  { envKey: "APP_GROQ_API_KEY", type: "groq" },
  { envKey: "APP_OPENCODE_GO_API_KEY", type: "opencode-go" },
  { envKey: "APP_OPENCODE_ZEN_API_KEY", type: "opencode-zen" },
];

for (const { envKey, type } of providerConfigs) {
  const apiKey = env[envKey];
  if (apiKey) {
    PROVIDER_CONFIGS.push({
      apiKey,
      cacheIdentifier: `${type}-cache-identifier`,
      id: AIProviderConfigIdSchema.parse(`${type}-config-id`),
      type,
    });
  }
}

const MODEL_URI =
  // "anthropic/claude-sonnet-4?provider=anthropic&providerConfigId=anthropic-config-id";
  // "openai/gpt-5-mini?provider=openai&providerConfigId=openai-config-id";
  // "google/gemini-2.5-pro?provider=google&providerConfigId=google-config-id";
  // "google/gemini-2.5-flash?provider=google&providerConfigId=google-config-id";
  "x-ai/grok-4.3?provider=openrouter&providerConfigId=openrouter-config-id";
// "google/gemini-3-pro-preview?provider=openrouter&providerConfigId=openrouter-config-id";
// "openai/gpt-5.2?provider=openrouter&providerConfigId=openrouter-config-id";

function assertModelURIConfigured(modelURI: string) {
  const query = modelURI.split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  const providerConfigId = params.get("providerConfigId");
  if (!providerConfigId) {
    return;
  }
  const found = PROVIDER_CONFIGS.some(
    (config) => config.id === providerConfigId,
  );
  if (found) {
    return;
  }
  const provider = params.get("provider");
  const envKey = providerConfigs.find(
    (entry) => entry.type === provider,
  )?.envKey;
  const hint = envKey
    ? ` Set ${envKey} in your environment (e.g. packages/workspace/.env) and re-run.`
    : "";
  throw new Error(
    `No provider config found for "${providerConfigId}" (modelURI: ${modelURI}).${hint}`,
  );
}

console.log("Loaded provider configs:");
for (const config of PROVIDER_CONFIGS) {
  console.log(`  - ${config.type} (id: ${config.id})`);
}
console.log(`Active modelURI: ${MODEL_URI}`);

assertModelURIConfigured(MODEL_URI);

const registryDir = env.APP_REGISTRY_DIR_PATH
  ? path.resolve(env.APP_REGISTRY_DIR_PATH)
  : path.resolve("../../registry");
const rootDir = path.resolve("../../../workspace.local");
const places = workspacePlacesOf(
  {
    appVersion: "0.0.0-test",
    deviceId: newDeviceId(),
    nodeExecEnv: {},
    nativeSandbox: true,
    pnpmBinPath: await execa({ reject: false })`which pnpm`.then(
      (result) => result.stdout.trim() || "pnpm",
    ),
    registryDir,
    // Sibling directory to monorepo to avoid using same pnpm and git
    rootDir,
    runtimeDir: path.resolve("../../../workspace.local/runtime"),
    userDataDir: path.resolve("../../../workspace.local/machine"),
    workspaceMachineDir: path.resolve("../../../workspace.local/machine"),
    // Settled as a launch settles them: in the home folder's data folder, or
    // under INSTRUMENT_DATA_HOME.
    workFoldersDir: claimWorkFolders({
      label: () => "workspace-local",
      machineDir: path.resolve("../../../workspace.local/machine"),
      workspaceId: () => undefined,
    }).workFoldersDir,
    systemSkillsDir: path.resolve(import.meta.dirname, "../system-skills"),
    uvBinPath: await execa({ reject: false })`which uv`.then(
      (result) => result.stdout.trim() || "uv",
    ),
  },
  { isCopied: false },
);
const processWide: ProcessWide = {
  captureException: (...args: unknown[]) => {
    console.error("captureException", args);
  },
};
installReporter(processWide.captureException);
const context: WorkspaceRPCContext = {
  hasStarted: true,
  ...(await startWorkspace(
    {
      aiGatewayApp,
      places,
      processWide,
      services: servicesOf({
        apps: createMemoryAppsConfig(),
        browser: createStubBrowserConfig(),
        hosted: { webSearch: unavailableWebSearchClient },
        models: {
          getAIProviderConfigs: () => PROVIDER_CONFIGS,
          modelCache: noopModelCache,
        },
        preferences: PERSON_ALLOWS,
        trash: {
          trashItem: () => Promise.reject(new Error("Not implemented")),
        },
      }),
    },
    {
      inspect(event) {
        switch (event.type) {
          case "@xstate.action": {
            if (
              !event.action.type.startsWith("xstate.") &&
              event.action.type !== "actions"
            ) {
              console.log("action", event.action.type);
            }

            break;
          }
          case "@xstate.event": {
            if (!event.event.type.startsWith("xstate.")) {
              if (event.event.type === "taskEvent.tool-call-request-delta") {
                // Just log a single period per event with write not log
                process.stdout.write(".");
                return;
              }
              if (event.event.type.toLowerCase().includes("heartbeat")) {
                // Too verbose to log
                return;
              }
              console.log(
                "event",
                event.event.type,
                "value" in event.event ? event.event.value : event.event,
              );
            }

            break;
          }
          default: {
            break;
          }
        }
      },
    },
  )),
};

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

let chatId: ChatId | undefined;

const FAKE_FILES = {
  audio: {
    content: "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
    filename: "sample.wav",
    mimeType: "audio/wav",
  },
  image: {
    content:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    filename: "sample.png",
    mimeType: "image/png",
  },
  pdf: {
    content:
      "JVBERi0xLjQKJeLjz9MKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvTWVkaWFCb3hbMCAwIDMgM10+PgplbmRvYmoKeHJlZgowIDQKMDAwMDAwMDAwMCA2NTUzNSBmCjAwMDAwMDAwMTAgMDAwMDAgbgowMDAwMDAwMDUzIDAwMDAwIG4KMDAwMDAwMDEwMiAwMDAwMCBuCnRyYWlsZXIKPDwvU2l6ZSA0L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMTQ5CiUlRU9G",
    filename: "sample.pdf",
    mimeType: "application/pdf",
  },
  text: {
    content: "VGhpcyBpcyBhIHNhbXBsZSB0ZXh0IGZpbGUu",
    filename: "sample.txt",
    mimeType: "text/plain",
  },
};

function extractFilePrefix(input: string) {
  const prefixes = ["all:", "pdf:", "audio:", "image:", "text:"] as const;
  for (const prefix of prefixes) {
    if (input.toLowerCase().startsWith(prefix)) {
      if (prefix === "all:") {
        return {
          files: Object.values(FAKE_FILES).map((file) => ({
            ...file,
            mimeType: file.mimeType,
            size: Buffer.from(file.content, "base64").length,
          })),
          prompt: input.slice(prefix.length).trim(),
        };
      }
      const type = prefix.slice(0, -1) as keyof typeof FAKE_FILES;
      return {
        files: [
          {
            ...FAKE_FILES[type],
            mimeType: FAKE_FILES[type].mimeType,
            size: Buffer.from(FAKE_FILES[type].content, "base64").length,
          },
        ],
        prompt: input.slice(prefix.length).trim(),
      };
    }
  }
  return { files: undefined, prompt: input };
}

let savedSessionId: StoreId.Session | undefined;

console.log("Enter task prompt (press Enter to submit):");
rl.on("line", (input) => {
  if (input.trim()) {
    const trimmedInput = input.trim();
    const isChatMode = trimmedInput.toLowerCase().startsWith("chat:");
    const textAfterChatPrefix = isChatMode
      ? trimmedInput.slice(5).trim()
      : trimmedInput;
    const { files, prompt } = extractFilePrefix(textAfterChatPrefix);

    if (chatId) {
      void call(
        messageRoute.create,
        {
          files,
          id: chatId,
          modelURI: MODEL_URI,
          prompt,
          sessionId: savedSessionId,
        },
        { context },
      ).then(({ sessionId }) => {
        savedSessionId = sessionId;
      });
    } else {
      void startRun(
        {
          files,
          kind: "task",
          modelURI: MODEL_URI,
          name: defaultTaskName(prompt),
          prompt,
        },
        context.services,
      ).then((newTask) => {
        chatId = newTask.id;
        savedSessionId = newTask.sessionId;
      });
    }
  }
  console.log("\nEnter another task prompt (press Enter to submit):");
});

let isShuttingDown = false;

function shutdown(exitCode = 0) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  process.exitCode = exitCode;
  context.services.workspace.stop();
  rl.close();
}

rl.once("close", () => {
  shutdown();
});
process.once("SIGINT", () => {
  shutdown(130);
});
process.once("SIGTERM", () => {
  shutdown(143);
});
