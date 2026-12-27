// The programs the workspace runs on this computer: where they are, what PATH
// they are found on, and how they are ended.
export { closeAgentBrowserSessionsOfEndedApps } from "../lib/agent-browser-cleanup";
export { BACKGROUND_PROCESS_TEARDOWN_MS } from "../lib/background-process-teardown";
export { STOP_AGENTS_FOR_QUIT_MS } from "../lib/chat/stop-failsafe";
export { FFMPEG_PATH, FFPROBE_PATH } from "../lib/ffmpeg";
export { loginShellAnswered, shellPathReady } from "../lib/login-shell-path";
export { programSearchPath } from "../lib/program-search-path";
export { SEVEN_ZIP_PATH } from "../lib/seven-zip";
export {
  processExists,
  terminateProcess,
  terminateSubprocessTree,
} from "../lib/subprocess-tree";
