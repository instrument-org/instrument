import { AGENT_SETTINGS } from "@/shared/agent-settings";
import { WORKSPACE_SETTINGS } from "@instrument-org/workspace/client";

/** Every setting a chat reads with `instrument settings`: the app's own, and those the workspace keeps. */
export const SETTINGS_FOR_CHATS = { ...AGENT_SETTINGS, ...WORKSPACE_SETTINGS };
