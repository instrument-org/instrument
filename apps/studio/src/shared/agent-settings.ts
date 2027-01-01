import { APP_NAME } from "@instrument-org/shared";

/**
 * The app's settings a chat reads and changes with `instrument settings`, by
 * id, beside the workspace's own (`WORKSPACE_SETTINGS`).
 * One with a row in Settings has that row's id (`settings-index.ts`), which a
 * test holds, so its link lands there; `row: false` is for one set elsewhere
 * in the app, and `row` names the row for one drawn inside another.
 *
 * `changeable: false` is the person's to change: a chat says what it is and
 * links it. Permissions, sign-ins, keys, the plan, the models chats run on
 * (which decide what the person is billed) and anything that deletes are not
 * here at all, and never become changeable here.
 */
export const AGENT_SETTINGS = {
  theme: {
    changeable: true,
    detail: "The app's color scheme. system follows the computer's.",
    title: "Theme",
  },
  zoom: {
    changeable: true,
    detail: `How large everything in ${APP_NAME} is. Pages in its browser have a zoom of their own.`,
    title: "Text size",
  },
  notifications: {
    changeable: true,
    detail: `When this computer shows a desktop notification of a chat: always, every run of a scheduled chat included; while the user is in another app (unfocused), and of a scheduled run with news or a question wherever they are; only of a chat that needs them or a scheduled run with news (needs-you); or never. The computer's own notification permission for ${APP_NAME} also has to be on.`,
    title: "Notify me",
  },
  "app-icon-alert": {
    changeable: true,
    detail: `Whether ${APP_NAME}'s icon bounces in the Dock (flashes in the taskbar on Windows and Linux) when a chat asks the user something while they're in another app.`,
    title: "Alert when a chat needs you",
  },
  "app-icon-badge": {
    changeable: true,
    detail: `Whether ${APP_NAME}'s icon shows a badge while chats wait for the user's answer: their count in the Dock, a dot on the taskbar button on Windows. None on Linux.`,
    title: "Badge the app icon",
  },
  "dictation-microphone": {
    changeable: true,
    detail:
      "The microphone dictation records from. default is the computer's own input, and the only choice until the computer lets the app use a microphone.",
    title: "Dictation microphone",
  },
  "dictation-language": {
    changeable: true,
    detail:
      "The language dictation listens for. auto detects it. It needs an Instrument account, except where the language's dictation is downloaded to this computer. Dictation also needs the computer to let the app use a microphone.",
    title: "Dictation language",
  },
  "dictation-sounds": {
    changeable: true,
    detail: "A short sound when dictation starts and when it stops.",
    title: "Dictation sounds",
  },
  "listen-voice": {
    changeable: true,
    detail:
      "The voice Listen, the button under each reply, reads it aloud in. English only.",
    title: "Listen voice",
  },
  "listen-speed": {
    changeable: true,
    detail: "How fast Listen reads a reply aloud.",
    title: "Listen speed",
  },
  "suggest-apps": {
    changeable: true,
    detail:
      "On a site the app directory has an app for, one the user has not added, a banner at the top of the page offers to add it to their apps, once per site.",
    title: "Suggest apps",
  },
  "search-engine": {
    changeable: true,
    detail:
      "Where words typed into the address bar are searched, and where they are sent for suggestions when those are on.",
    title: "Search engine",
  },
  "suggest-searches": {
    changeable: false,
    detail:
      "What the user types into the address bar goes to their search engine as they type, so it can suggest searches.",
    title: "Suggest searches",
  },
  "block-ads": {
    afterChange: "Pages already open change once reloaded.",
    changeable: true,
    detail: `Ads and trackers are blocked in ${APP_NAME}'s browser, except on sites the user turned blocking off for with the shield in the site's toolbar. A page already open follows once it is reloaded. For your own tabs alone, use agent-browser adblock.`,
    row: false,
    title: "Block ads",
  },
  "bookmarks-bar": {
    changeable: true,
    detail:
      "The bookmarks bar shows on every tab but a chat's. Off, it shows on a new tab alone.",
    row: false,
    title: "Bookmarks bar",
  },
  "offer-feedback": {
    changeable: true,
    detail: `${APP_NAME} now and then asks how a chat went, or how the user would feel without ${APP_NAME} on a card at the sidebar's foot, and a chat may offer to send a problem to the team. A chat is never sent without the user's yes; an answer on the sidebar's card is sent as it is pressed.`,
    title: "Ask for feedback",
  },
  "keep-history": {
    changeable: false,
    detail: `${APP_NAME} keeps the pages, files and chats the user opens.`,
    title: "Save history",
  },
  "keep-running": {
    changeable: false,
    detail: `While a chat is scheduled, ${APP_NAME} keeps running behind its icon in the menu bar or system tray with every window closed, and quitting from the app menu on a Mac only closes the windows. Quit from that icon stops it.`,
    title: "Keep running in the menu bar",
  },
  "open-at-login": {
    changeable: false,
    detail: `The computer opens ${APP_NAME} when the user logs in, with no window up while a chat is scheduled. Turned off when the last scheduled chat goes.`,
    title: "Open at login",
  },
  "share-activity": {
    changeable: false,
    detail: `Chats see what the user just did in ${APP_NAME}.`,
    title: "Share recent activity with chats",
  },
  "share-region": {
    changeable: false,
    detail: "Chats are told the country the user's computer is set to.",
    title: "Share your region with chats",
  },
  "send-error-reports": {
    changeable: false,
    detail: "Crash and error reports are sent without asking. Chats never are.",
    title: "Send error reports automatically",
  },
  "count-active-users": {
    changeable: false,
    detail: `Once a day, ${APP_NAME} adds one to the ${APP_NAME} team's count of copies in use, with its version, system, install month and whether the user is signed in. No chats, files, typing or anything that identifies the user.`,
    title: "Help count active users",
  },
} as const satisfies Record<
  string,
  {
    /** Said after a change, where the change does not show everywhere at once. */
    afterChange?: string;
    changeable: boolean;
    detail: string;
    row?: false | string;
    title: string;
  }
>;

export type AgentSettingId = keyof typeof AGENT_SETTINGS;
