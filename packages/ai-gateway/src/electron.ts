// What the desktop app's main process loads from the AI gateway: model lists
// and their settings, provider metadata, platform refusals and
// Claude Code's sign-in and release. Nothing here imports the AI SDK (`ai`) or
// the MCP SDK, which load with the proxy and what calls a model from the
// package root. `apps/studio/scripts/startup-imports.test.ts` fails when
// anything here reaches either.
export { CLIENT_SESSION_ID_HEADER } from "./constants";
export { providerOptionsForModel } from "./lib/ai-sdk-provider-options";
export * from "./lib/decision-model";
export { TypedError as AIGatewayTypedError } from "./lib/errors";
export * from "./lib/fetch-model";
export * from "./lib/fetch-model-results";
export { chatGPTAccountDefaultModel } from "./lib/fetch-models/chatgpt";
export {
  type ClaudeAccountUsage,
  fetchClaudeAccountUsage,
} from "./lib/providers/claude-account/fetch-usage";
export {
  type ClaudeCodeRelease,
  claudeCodeRelease,
  compareClaudeCodeVersions,
  runsClaudeCode,
} from "./lib/providers/claude-account/release";
export {
  claudeCodeEnvironment,
  setClaudeCodeSystemProxy,
} from "./lib/providers/claude-account/environment";
export { RESUME_FOLDERS } from "./lib/providers/claude-account/resume-record";
export {
  CLAUDE_WEB_SEARCH_TOOL_NAME,
  ClaudeWebSearchResultSchema,
} from "./lib/providers/claude-account/web-search";
export {
  type ClaudeCodeSignIn,
  startClaudeCodeSignIn,
  UnusableCodeError,
} from "./lib/providers/claude-account/sign-in";
export * from "./lib/find-cached-model";
export * from "./lib/image-models";
export * from "./lib/image-capabilities";
export {
  resetConnectionPaces,
  sendAtPlatformPace,
} from "./lib/connection-pace";
export { connectionName, MediaModelUnavailable } from "./lib/media-models";
export { imageModelNames, videoModelNames } from "./lib/media-model-names";
export { isRouterModel } from "./lib/is-router-model";
export * from "./lib/model-cache";
export {
  applyServedModelSettings,
  LABELS as EFFORT_LABELS,
  FAST_OFF,
  FAST_OFF_OTHERWISE,
  modelChoicesFor,
  SENDABLE as SENDABLE_EFFORTS,
  takenChoice,
} from "./lib/model-choices";
export { modelDetailsFor } from "./lib/model-details";
export * from "./lib/list-failure-reason";
export * from "./lib/model-list";
export { onReportedFastMode } from "./lib/reported-fast-mode";
export { modelDisplayName } from "./lib/model-display-name";
export { withClaudeAutoCompactLimit } from "./lib/claude-auto-compact-limit";
export { modelNameFromURI } from "./lib/model-name-from-uri";
export { findReplacement, readModelURI } from "./lib/find-replacement";
export * from "./lib/route-model";
export { namesSameModel } from "./lib/names-same-model";
export { baseURLWithDefault } from "./lib/providers/base-url-with-default";
export { fetchCredits } from "./lib/providers/fetch-credits";
export {
  planRefusalIn,
  platformRefusalCode,
  readPlatformRefusal,
} from "./lib/read-platform-refusal";
export {
  getAllProviderMetadata,
  getProviderMetadata,
  makesImages,
  makesVideo,
} from "./lib/providers/metadata";
export type {
  ImageGenerationProviderType,
  VideoGenerationProviderType,
} from "./lib/providers/metadata";
export {
  catalogEffort,
  REASONING_EFFORTS,
  type ReasoningEffort,
} from "./lib/reasoning-effort";
export * from "./lib/select-provider-configs";
export * from "./lib/video-models";
export { verifyAPIKey } from "./lib/verify-api-key";
export {
  CHAT_CONTEXT_LENGTH_FLOOR,
  fetchLocalContextLength,
} from "./lib/fetch-models/local-context-length";
export * from "./schemas/image-model";
export * from "./schemas/model";
export * from "./schemas/model-choice";
export * from "./schemas/model-uri";
export * from "./schemas/provider-config";
export * from "./schemas/provider-metadata";
export * from "./schemas/video-model";
export type * from "./types";
