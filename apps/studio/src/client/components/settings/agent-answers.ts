import { type AgentAnswer } from "@/client/components/window/agent-answers";

import { type SETTINGS_FOR_CHATS } from "./settings-for-chats";
import { type SettingId } from "./settings-index";

/** A setting `instrument settings` can change. */
type ChangeableSettingId = {
  [Id in keyof typeof SETTINGS_FOR_CHATS]: (typeof SETTINGS_FOR_CHATS)[Id]["changeable"] extends true
    ? Id
    : never;
}[keyof typeof SETTINGS_FOR_CHATS];

const READ_ONLY = {
  not: "the person’s to change: `instrument settings` says what it is and links its row",
} as const;

const NO_SWITCH = {
  not: "shows where something stands, or links to it, with nothing to set",
} as const;

const DEVELOPER = { not: "drawn in developer mode alone" } as const;

const SIGN_IN = {
  not: "a sign-in, a key or the plan, which `instrument settings` never changes",
} as const;

const PERMISSION = {
  not: "a permission, which `instrument settings` never changes",
} as const;

/**
 * Every row of Settings (`SettingId`), answered by the setting
 * `instrument settings` changes there. A setting with no row of its own
 * (`row: false` in `AGENT_SETTINGS`) is set elsewhere in the app.
 */
export const SETTING_ANSWERS = {
  account: SIGN_IN,
  "activity-history": NO_SWITCH,
  "add-provider": SIGN_IN,
  "always-open": PERMISSION,
  "api-server": DEVELOPER,
  "app-icon-alert": "app-icon-alert",
  "app-icon-badge": "app-icon-badge",
  "broken-folders": NO_SWITCH,
  "chatgpt-account": SIGN_IN,
  "claude-account": SIGN_IN,
  "clear-activity": { not: "deletes, which `instrument settings` never does" },
  "default-model": {
    not: "the model chats run on, which decides what the person is billed",
  },
  "dictation-here": {
    not: "a download the person asks for, which `instrument settings` never starts or removes",
  },
  "dictation-language": "dictation-language",
  "dictation-microphone": "dictation-microphone",
  "dictation-sounds": "dictation-sounds",
  "dictation-transcribe-with": {
    not: "whether the person’s recordings are uploaded, which is theirs to choose",
  },
  "listen-speed": "listen-speed",
  "listen-voice": "listen-voice",
  "count-active-users": READ_ONLY,
  "diagnostic-log": NO_SWITCH,
  "grok-account": SIGN_IN,
  "image-model": {
    not: "the model chats make images with, which decides what the person is billed",
  },
  instructions: {
    not: "a file, the workspace’s AGENTS.md (or CLAUDE.md), edited as any file is when the person asks",
  },
  "instrument-folder": {
    not: "moves where every chat, project and memory is stored, which is the person’s",
  },
  "keep-history": READ_ONLY,
  "keep-running": READ_ONLY,
  libreoffice: { not: "deletes, which `instrument settings` never does" },
  "local-network": PERMISSION,
  location: PERMISSION,
  "memory-folder": NO_SWITCH,
  "memory-import": {
    not: "an import the person starts in a chat of its own; the agent saves memories with `instrument memory`",
  },
  "memory-weekly-updates": {
    not: "a scheduled chat, which `instrument chats schedule` pauses and resumes",
  },
  "microphone-access": {
    not: "the computer’s permission, which only the person can give",
  },
  notifications: "notifications",
  "offer-feedback": "offer-feedback",
  "open-at-login": READ_ONLY,
  "open-source": NO_SWITCH,
  "open-links-without-asking": PERMISSION,
  plan: SIGN_IN,
  "release-channel": DEVELOPER,
  "reset-permissions": PERMISSION,
  "search-engine": "search-engine",
  "secure-storage": NO_SWITCH,
  "send-error-reports": READ_ONLY,
  "share-activity": READ_ONLY,
  "share-region": READ_ONLY,
  sync: NO_SWITCH,
  "new-skill": {
    not: "starts a chat that writes a skill, which the agent does in any chat",
  },
  "suggest-apps": "suggest-apps",
  "suggest-next-message": "suggest-next-message",
  "suggest-searches": READ_ONLY,
  theme: "theme",
  "use-folders-without-asking": PERMISSION,
  version: NO_SWITCH,
  "video-model": {
    not: "the model chats make videos with, which decides what the person is billed",
  },
  "working-files": {
    not: "moves files to the Trash, which `instrument settings` never does",
  },
  workspaces: DEVELOPER,
  zoom: "zoom",
} as const satisfies Record<SettingId, AgentAnswer<ChangeableSettingId>>;
