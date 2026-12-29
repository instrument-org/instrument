import { CALENDAR_APP, CONTACTS_APP, REMINDERS_APP } from "./helper-apps";
import { MUSIC_APP } from "./music-app";
import { PHONE_APP } from "./phone-app";
import { PHOTOS_APP } from "./photos-app";
import { MAIL_APP, MESSAGES_APP, NOTES_APP } from "./script-apps";
import { SAFARI_APP } from "./safari-app";
import { type MacAppDefinition } from "./tool";
import { VOICE_MEMOS_APP } from "./voice-memos-app";

/**
 * The Mac's own apps Instrument bundles an MCP server for, each an ordinary
 * local MCP app whose manifest names its server here (`runtime: bundled`).
 */
export const MAC_APPS: readonly MacAppDefinition[] = [
  CALENDAR_APP,
  CONTACTS_APP,
  MAIL_APP,
  MESSAGES_APP,
  MUSIC_APP,
  NOTES_APP,
  PHONE_APP,
  PHOTOS_APP,
  REMINDERS_APP,
  SAFARI_APP,
  VOICE_MEMOS_APP,
];
