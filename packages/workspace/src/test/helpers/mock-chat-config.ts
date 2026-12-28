import { type ImageModelV4, type LanguageModelV4 } from "@ai-sdk/provider";
import {
  type AISDKImageModelResult,
  type AISDKWebSearchModelResult,
} from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
// The values come from the subpaths rather than the package root, which every
// test file using this helper would otherwise pay a second of module
// evaluation for. See the comment on the gateway's `schemas` barrel.
import {
  type AIGatewayModel,
  AIGatewayProviderConfig,
  TEST_IMAGE_MODEL_OVERRIDE_KEY,
  TEST_MODEL_OVERRIDE_KEY,
  TEST_WEB_SEARCH_MODEL_OVERRIDE_KEY,
} from "@instrument-org/ai-gateway/schemas";
import { AI_GATEWAY_API_KEY_NOT_NEEDED } from "@instrument-org/shared";
import { createHash } from "node:crypto";
import path from "node:path";

import { TASKS_DIR_NAME } from "../../constants";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { workspaceLayout } from "../../lib/workspace-layout";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  unavailableWebSearchClient,
  type WebSearchClient,
} from "../../schemas/web-search";
import { createMockAIGatewayModel } from "./mock-ai-gateway-model";
import { mxcTestConfig } from "./mxc-test-config";
import { createStubBrowserConfig } from "./stub-browser-config";
import { MOCK_WORKSPACE_ROOT } from "./mock-workspace-root";
import { PERSON_ALLOWS } from "./person-allows";
import { forgetChat, placeChat } from "../../lib/record-folders";
import { StoreId } from "../../schemas/store-id";
import { newDeviceId } from "../../lib/records/device-id";
import { installProcessWide } from "../../lib/process-wide";
import { installReporter } from "../../lib/reporter";
import { type WorkspaceServices } from "../../lib/workspace-services";
import { createMockServices } from "./mock-services";
import { recordingWorkspace } from "./recording-workspace";
import { useOnlyPlaces, usePlaces } from "./use-places";

const MOCK_WORKSPACE_DIR = path.join(MOCK_WORKSPACE_ROOT, "workspace");
// Outside the workspace, as this computer's folder for it is.
const MOCK_WORKSPACE_MACHINE_DIR = path.join(
  MOCK_WORKSPACE_ROOT,
  "workspace-machine",
);
const MOCK_WORKSPACE_LAYOUT = workspaceLayout(MOCK_WORKSPACE_DIR);

export const MOCK_WORKSPACE_DIRS = {
  registry: path.join(MOCK_WORKSPACE_DIR, "registry"),
  root: MOCK_WORKSPACE_DIR,
  runtime: path.join(MOCK_WORKSPACE_DIR, "runtime"),
  systemSkills: path.join(MOCK_WORKSPACE_DIR, "system-skills"),
  chats: MOCK_WORKSPACE_LAYOUT.chatsDir,
  machine: MOCK_WORKSPACE_MACHINE_DIR,
  tasks: path.join(MOCK_WORKSPACE_DIR, TASKS_DIR_NAME),
  work: path.join(MOCK_WORKSPACE_MACHINE_DIR, "work"),
} as const;

// Provider configs registered by createMockChatConfig. Its services'
// getAIProviderConfigs returns all of them so a test running two sessions with
// distinct models (distinct providerConfigIds) resolves each to its own model
// override. Configs are keyed by id so same-id mocks overwrite.
const mockProviderConfigs = new Map<
  string,
  ReturnType<typeof AIGatewayProviderConfig.Schema.parse>
>();

/**
 * Gives a test of the chat `id` its places, back as they were once the
 * test ends (`usePlaces`), and what the
 * whole process does alike, and puts the chat in the folder index. Answers
 * the chat and the services to hand the code under test.
 */
export function createMockChatConfig(
  id: ChatId,
  options: {
    aiSDKModel?: LanguageModelV4;
    /**
     * Models this config's provider knows about, for the paths that resolve an
     * id the app did not ask for. Empty by default, which is the cold-cache
     * outcome those paths all have to survive anyway.
     */
    catalog?: AIGatewayModel.Type[];
    imageModel?: ImageModelV4;
    /** What the host says about searching every model through the platform. */
    isPlatformSearchForEveryModel?: () => boolean;
    model?: AIGatewayModel.Type;
    /**
     * Leaves the id out of the folder index, for a test that makes the chat
     * itself through `initializeChat`, which places it.
     */
    unplaced?: boolean;
    webSearch?: WebSearchClient;
    webSearchModel?: AISDKWebSearchModelResult;
  } = {},
): { chatId: ChatId; services: WorkspaceServices } {
  const model = options.model ?? createMockAIGatewayModel();

  const config = AIGatewayProviderConfig.Schema.parse({
    apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
    cacheIdentifier: "test-cache",
    id: model.params.providerConfigId,
    type: model.params.provider,
  });

  if (options.aiSDKModel) {
    (config as { [TEST_MODEL_OVERRIDE_KEY]?: LanguageModelV4 })[
      TEST_MODEL_OVERRIDE_KEY
    ] = options.aiSDKModel;
  }

  if (options.imageModel) {
    (
      config as {
        [TEST_IMAGE_MODEL_OVERRIDE_KEY]?: AISDKImageModelResult;
      }
    )[TEST_IMAGE_MODEL_OVERRIDE_KEY] = {
      model: options.imageModel,
      type: "image",
    };
  }

  if (options.webSearchModel) {
    (
      config as {
        [TEST_WEB_SEARCH_MODEL_OVERRIDE_KEY]?: AISDKWebSearchModelResult;
      }
    )[TEST_WEB_SEARCH_MODEL_OVERRIDE_KEY] = options.webSearchModel;
  }

  useOnlyPlaces({
    appVersion: "0.0.0-test",
    deviceId: newDeviceId(),
    nodeExecEnv: {},
    pnpmBinPath: AbsolutePathSchema.parse(path.resolve("/tmp/pnpm")),
    registryDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.registry),
    chatsDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.chats),
    rootDir: WorkspaceDirSchema.parse(MOCK_WORKSPACE_DIR),
    runtimeDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.runtime),
    systemSkillsDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.systemSkills),
    legacyTasksDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.chats),
    tempFolders: [],
    uvBinPath: AbsolutePathSchema.parse(path.resolve("/tmp/uv")),
    workFoldersDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.work),
    userDataDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.machine),
    workspaceMachineDir: AbsolutePathSchema.parse(MOCK_WORKSPACE_DIRS.machine),
    ...mxcTestConfig(),
  });

  mockProviderConfigs.set(config.id, config);
  const services = createMockServices({
    apps: createMemoryAppsConfig(),
    browser: createStubBrowserConfig(),
    files: {},
    hosted: {
      isPlatformSearchForEveryModel: options.isPlatformSearchForEveryModel,
      webSearch: options.webSearch ?? unavailableWebSearchClient,
    },
    models: {
      getAIProviderConfigs: () => [...mockProviderConfigs.values()],
      modelCache: options.catalog
        ? { ...noopModelCache, read: () => options.catalog }
        : noopModelCache,
    },
    personData: {},
    preferences: PERSON_ALLOWS,
    printing: undefined,
    tabHost: {},
    trash: {
      // Gone from where it was, as the Trash leaves it.
      trashItem: (target) => fs.rm(target, { force: true, recursive: true }),
    },
    workspace: recordingWorkspace(),
  });
  // As the process that runs the workspace does when it starts.
  installProcessWide(services);
  installReporter((...args: unknown[]) => {
    console.error("captureException", args);
  });
  if (!options.unplaced) {
    knowChat(id);
  }

  return { chatId: id, services };
}

/**
 * Puts a chat in the folder index at the places' `chatsDir`, so `chatDir`
 * answers for it before the test makes its folder, or without one. Its own
 * conversation is a session named after the chat rather than a fresh one,
 * so placing it mints no id a snapshot counts, and whatever a folder of the
 * same name on disk says is set aside.
 */
export function knowChat(id: ChatId) {
  forgetChat(id);
  placeChat(id, mockSessionOf(id));
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A session id made from a chat id, the same one every time. */
function mockSessionOf(id: ChatId): StoreId.Session {
  const digest = createHash("sha256").update(id).digest();
  const chars = [...digest.subarray(0, 25)].map((byte) => CROCKFORD[byte % 32]);
  return StoreId.SessionSchema.parse(`ses_0${chars.join("")}`);
}

// Returns a chat id whose record folder (chatDir) and work folder (workDir)
// both resolve to `dir`, by pointing the places' chatsDir and
// workFoldersDir at its parent. The dir's basename must be a valid id. A test
// of what lies apart between the two sets them apart itself.
export function createMockChatConfigForDir(
  dir: string,
  options: Parameters<typeof createMockChatConfig>[1] = {},
): ReturnType<typeof createMockChatConfig> {
  const id = ChatIdSchema.parse(path.basename(dir));
  const mock = createMockChatConfig(id, { ...options, unplaced: true });
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.dirname(dir)),
    workFoldersDir: AbsolutePathSchema.parse(path.dirname(dir)),
  });
  if (!options.unplaced) {
    knowChat(id);
  }
  return mock;
}

export { createStubBrowserConfig } from "./stub-browser-config";
