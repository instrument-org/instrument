import { GROK_CONNECT_COPY } from "@/client/lib/connect-copy";
import { type SettingsTab } from "@/client/atoms/settings-modal";
import { joinFuzzyFields } from "@/client/lib/join-fuzzy-fields";
import { APP_NAME } from "@instrument-org/shared";
import {
  FEATURE_METADATA,
  type FeatureName,
  FeatureNameSchema,
  type Features,
} from "@/shared/features";
import { boundedFuzzy } from "@/shared/bounded-fuzzy";
import {
  isSettingsSection,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from "@/shared/instrument-screens";

/**
 * One thing Settings search can find: a page, a row of one, or something a
 * page lists (a provider, a feature flag).
 */
export type SettingsEntry = {
  /**
   * What the row is for, which the decision model reads when the words of a
   * search match no title. Words are matched against the title, the page's
   * name and `otherWords`, never this.
   */
  detail?: string;
  /** A row that is drawn only in developer mode, on a page everyone sees. */
  developerOnly?: true;
  /** A row that is drawn only while a feature flag is on. */
  feature?: FeatureName;
  /** The row's `data-setting` mark, which a jump scrolls to and lights. */
  id: string;
  /**
   * For a button or link on a row, found by its own label: the row's mark,
   * which a jump lights in place of one of its own.
   */
  mark?: string;
  /**
   * What people also search for the row by, matched after the text it shows
   * and never highlighted.
   */
  otherWords?: string;
  /** A whole page, which opens at its top rather than at a row. */
  page?: true;
  tab: SettingsTab;
  title: string;
};

/** Whether a page draws the entry's row, by developer mode and the flags on. */
export function drawsEntry(
  entry: SettingsEntry,
  { developerMode, features }: { developerMode: boolean; features?: Features },
): boolean {
  return (
    (developerMode || entry.developerOnly !== true) &&
    (entry.feature === undefined || features?.[entry.feature] === true)
  );
}

/**
 * The rows every page draws, in the order they appear. A row a page draws
 * from data (a provider, a feature flag) is added where the search is made,
 * from the same queries the pages read.
 *
 * Each row's id here is put on it with {@link settingAnchor}, and a label
 * names its row's in `mark`. A test holds the two in step, so a row that is
 * moved or removed takes its entries with it.
 */
export const SETTINGS_INDEX = [
  {
    detail: `Who you’re signed in to ${APP_NAME} as`,
    id: "account",
    tab: "Account",
    title: `${APP_NAME} account`,
  },
  {
    detail: "Choose your preferred color scheme.",
    id: "theme",
    otherWords: "dark mode light appearance",
    tab: "General",
    title: "Theme",
  },
  {
    detail: "Make everything in the app larger or smaller.",
    id: "zoom",
    tab: "General",
    otherWords: "zoom font size bigger smaller",
    title: "Text size",
  },
  {
    detail: "Used when you search from the address bar.",
    id: "search-engine",
    tab: "General",
    title: "Search engine",
  },
  {
    detail:
      "What you type in the address bar is sent to your search engine as you type.",
    id: "suggest-searches",
    tab: "General",
    title: "Suggest searches",
  },
  {
    detail: "Show a desktop notification when a chat finishes or needs you.",
    id: "notifications",
    tab: "General",
    title: "Notify me",
  },
  {
    detail: "Bounce or flash the app icon when a chat asks you something.",
    id: "app-icon-alert",
    tab: "General",
    title: "Alert when a chat needs you",
  },
  {
    detail: "Show how many chats are waiting for your answer on the app icon.",
    id: "app-icon-badge",
    tab: "General",
    title: "Badge the app icon",
  },
  {
    detail: `With a chat scheduled, keep ${APP_NAME} running behind its icon in the menu bar or system tray with every window closed.`,
    id: "keep-running",
    tab: "General",
    title: "Keep running in the menu bar",
  },
  {
    detail: `Open ${APP_NAME} when you log in to this computer.`,
    id: "open-at-login",
    tab: "General",
    title: "Open at login",
  },
  {
    detail:
      "Download what it takes to dictate without an account or a connection, or remove it.",
    id: "dictation-here",
    tab: "General",
    title: "Dictation on this computer",
  },
  {
    detail: `Transcribe what you dictate on this computer or with your ${APP_NAME} account.`,
    id: "dictation-transcribe-with",
    tab: "General",
    title: "Transcribe dictation with",
  },
  {
    detail: "Pick the microphone you dictate into.",
    id: "dictation-microphone",
    tab: "General",
    title: "Dictation microphone",
  },
  {
    detail: "Pick the language you speak, or let dictation detect it.",
    id: "dictation-language",
    tab: "General",
    title: "Dictation language",
  },
  {
    detail: "A sound when dictation starts and stops.",
    id: "dictation-sounds",
    tab: "General",
    title: "Dictation sounds",
  },
  {
    detail: "Pick the voice replies are read aloud in.",
    id: "listen-voice",
    tab: "General",
    title: "Listen voice",
  },
  {
    detail: "Pick how fast replies are read aloud.",
    id: "listen-speed",
    tab: "General",
    title: "Listen speed",
  },
  {
    detail: `Whether your computer lets ${APP_NAME} use the microphone.`,
    id: "microphone-access",
    tab: "General",
    title: "Microphone access",
  },
  {
    detail: `Which version of ${APP_NAME} you have, and updates`,
    id: "version",
    tab: "About",
    title: "Version and updates",
  },
  {
    detail: "View the source, and the licenses of what it ships with.",
    id: "open-source",
    tab: "About",
    title: "Open source",
  },
  {
    detail: "Switch which API server the app uses.",
    developerOnly: true,
    id: "api-server",
    tab: "Developer",
    title: "API server",
  },
  {
    detail: "Get beta versions before they ship.",
    developerOnly: true,
    id: "release-channel",
    tab: "Developer",
    title: "Release channel",
  },
  {
    detail:
      "What every chat follows: a tone, a format, anything you’d say each time.",
    id: "instructions",
    tab: "General",
    title: "Instructions",
  },
  {
    detail: "After a reply, show a few things you might say next.",
    id: "suggest-next-message",
    tab: "General",
    title: "Suggest a next message",
  },
  {
    detail: "Offer to add an app when you visit its site.",
    id: "suggest-apps",
    tab: "Apps",
    title: "Suggest apps",
  },
  {
    detail: "A log on this computer to send with a problem report",
    id: "diagnostic-log",
    tab: "About",
    title: "Diagnostic log",
  },
  {
    detail: "Send crash and error reports without asking. Chats never are.",
    id: "send-error-reports",
    tab: "About",
    title: "Send error reports automatically",
  },
  {
    detail: `${APP_NAME} asks how it’s working for you, and offers to report a problem.`,
    id: "offer-feedback",
    tab: "About",
    title: "Ask for feedback",
  },
  {
    detail: `A daily count of the copies of ${APP_NAME} in use, without anything that identifies you.`,
    id: "count-active-users",
    tab: "About",
    title: "Help count active users",
  },
  {
    detail: "Your free trial or subscription, and changing your plan",
    id: "plan",
    tab: "Account",
    title: "Plan",
  },
  {
    detail: "Switch to another plan, or change your card or find invoices.",
    id: "change-plan",
    mark: "plan",
    tab: "Account",
    title: "Manage plan",
  },
  {
    detail:
      "Your card and invoices, and canceling your subscription, in Stripe",
    id: "billing-portal",
    mark: "plan",
    tab: "Account",
    title: "Payment method and invoices",
  },
  {
    detail: "Your card, invoices and subscription, in Stripe",
    id: "manage-billing",
    mark: "plan",
    tab: "Account",
    title: "Manage billing",
  },
  {
    detail: "Bring in what another AI knows about you.",
    id: "memory-import",
    tab: "Memory",
    title: "Import from another AI",
  },
  {
    detail: "Read recent chats once a week and save what’s worth remembering.",
    id: "memory-weekly-updates",
    tab: "Memory",
    title: "Update memories every week",
  },
  {
    detail:
      "Open the folder of your memories, where each one is a file you can read or change.",
    id: "memory-folder",
    tab: "Memory",
    title: "Memory folder",
  },
  {
    detail: "New chats start with this model.",
    id: "default-model",
    tab: "Providers",
    title: "Default model",
  },
  {
    detail: "The model used for image generation.",
    id: "image-model",
    tab: "Providers",
    title: "Image model",
  },
  {
    detail: "The model used for video generation.",
    id: "video-model",
    tab: "Providers",
    title: "Video model",
  },
  {
    detail: "Use a model with your own key.",
    id: "add-provider",
    tab: "Providers",
    title: "Add an AI provider",
  },
  {
    detail: "Use your ChatGPT Plus or Pro subscription.",
    id: "chatgpt-account",
    tab: "Providers",
    title: "ChatGPT account",
  },
  {
    detail: "Use your Claude subscription.",
    id: "claude-account",
    tab: "Providers",
    title: "Claude account",
  },
  {
    detail: GROK_CONNECT_COPY.caption,
    id: "grok-account",
    tab: "Providers",
    title: "Grok account",
  },
  {
    detail: "Use any folder that isn’t marked Not allowed, without asking.",
    id: "use-folders-without-asking",
    tab: "Permissions",
    title: "Use folders without asking",
  },
  {
    detail:
      "Whether chats can use your location: the exact one on a Mac that lets Instrument use it, otherwise an estimate from your internet address.",
    id: "location",
    tab: "Permissions",
    title: "Your location",
  },
  {
    detail:
      "Whether chats are told the country your computer is set to, so answers fit it.",
    id: "share-region",
    tab: "Permissions",
    title: "Share your region with chats",
  },
  {
    detail: `On a Mac, whether ${APP_NAME} can find and connect to devices on your network, such as a file server or smart home hub.`,
    id: "local-network",
    tab: "Permissions",
    title: "Local network",
  },
  {
    detail:
      "Apps whose links open without asking, once you’ve chosen that for one.",
    id: "open-links-without-asking",
    tab: "Permissions",
    title: "Open links without asking",
  },
  {
    detail: `Your Instrument folder, each chat’s files, past chats and caches, which every chat can use because ${APP_NAME} needs them.`,
    id: "always-open",
    tab: "Permissions",
    title: "Folders every chat can use",
  },
  {
    detail: `Put every folder and app back the way they were when you installed ${APP_NAME}.`,
    id: "reset-permissions",
    tab: "Permissions",
    title: "Reset permissions",
  },
  {
    detail: "Ask for a skill that teaches a new way of working.",
    id: "new-skill",
    tab: "Skills",
    title: "New skill",
  },
  {
    detail: "Where your chats, projects and memories are kept, and moving them",
    id: "instrument-folder",
    tab: "Storage",
    title: "Instrument folder",
  },
  {
    detail:
      "Whether chats and settings on this computer are up to date with your Instrument folder, when they last synced, and chats that couldn’t sync",
    id: "sync",
    tab: "Storage",
    title: "Sync",
  },
  {
    detail:
      "The screenshots, notes and other files chats saved while working, by chat, and moving them to the Trash",
    id: "working-files",
    tab: "Storage",
    title: "Working files",
  },
  {
    detail: "Switch between, make and delete workspaces.",
    developerOnly: true,
    id: "workspaces",
    tab: "Storage",
    title: "Workspaces",
  },
  {
    detail:
      "The LibreOffice downloaded for Word, PowerPoint and Excel files, and removing it",
    id: "libreoffice",
    tab: "Storage",
    title: "LibreOffice",
  },
  {
    detail: "Chats in your Instrument folder that can’t be opened",
    id: "broken-folders",
    tab: "Storage",
    title: "Chats that can’t be opened",
  },
  {
    detail: "Whether this computer can encrypt saved keys",
    id: "secure-storage",
    tab: "Developer",
    title: "Secure storage",
  },
  {
    detail: `Whether ${APP_NAME} keeps the pages, files and chats you open, so you can find them again and a chat can tell which file you mean.`,
    id: "keep-history",
    tab: "Activity",
    title: "Save history",
  },
  {
    detail: `Whether chats see what you just did in ${APP_NAME}, like a folder you opened or files you moved, so they can tell what you mean.`,
    id: "share-activity",
    tab: "Activity",
    title: "Share recent activity with chats",
  },
  {
    detail: `The history of what you did in ${APP_NAME} and when, with the AI your chats used, which you can search, export or clear.`,
    id: "activity-history",
    tab: "Activity",
    title: "Show history",
  },
  {
    detail:
      "Clear the record of files and chats you opened, changes you made and AI usage, or the websites you visited, their cookies and cached files, from a time range.",
    id: "clear-activity",
    tab: "Activity",
    title: "Clear history",
  },
  {
    id: "release-notes",
    mark: "version",
    tab: "About",
    title: "What’s new",
  },
  {
    id: "check-for-updates",
    mark: "version",
    tab: "About",
    title: "Check for updates",
  },
  {
    id: "download-updates",
    mark: "version",
    tab: "About",
    title: "Download updates automatically",
  },
  {
    id: "view-source",
    mark: "open-source",
    tab: "About",
    title: "View source on GitHub",
  },
  {
    id: "third-party-licenses",
    mark: "open-source",
    tab: "About",
    title: "Third-party licenses",
  },
  {
    id: "test-notification",
    mark: "notifications",
    tab: "General",
    title: "Send a test notification",
  },
  { id: "view-log", mark: "diagnostic-log", tab: "About", title: "View log" },
  {
    id: "log-out",
    mark: "account",
    otherWords: "log out logout",
    tab: "Account",
    title: "Sign out",
  },
] as const satisfies readonly SettingsEntry[];

/** A row's mark: the id of an entry that isn't a label on another row. */
export type SettingId = Exclude<
  (typeof SETTINGS_INDEX)[number],
  { mark: string }
>["id"];

/**
 * The mark a jump finds a row by. Put it on the row's own content rather than
 * a card around it: the flash rounds the box it lights, and a card keeps its
 * own corners.
 */
export function settingAnchor(
  id: SettingId | `${"feature" | "provider"}:${string}`,
) {
  return { "data-setting": id };
}

/**
 * Each page of Settings, in the order its sidebar lists them, with what it is
 * for and who sees it: `developerOnly` for a page only developer mode lists
 * (Developer also while one of its flags is on), `feature` for one listed
 * only while that flag is on, `shownWhen` for one the sidebar lists only
 * while it has something to show. Typed against every tab, so a page added to
 * Settings does not build until it is described here.
 */
export const SETTINGS_PAGES: Record<
  SettingsTab,
  {
    detail: string;
    developerOnly?: true;
    feature?: FeatureName;
    shownWhen?: string;
  }
> = {
  General: {
    detail: `How ${APP_NAME} looks, notifications, suggested messages, the microphone, language and sounds of dictation, and the voice replies are read aloud in.`,
  },
  Account: {
    detail: `Who you’re signed in to ${APP_NAME} as, your plan and its usage limits, and billing.`,
  },
  Providers: {
    detail: `The AI models ${APP_NAME} can use: your ChatGPT, Claude or Grok subscription, or a provider you add with your own key.`,
  },
  Apps: {
    detail: `The services ${APP_NAME} works in for you, and connecting another.`,
  },
  Memory: {
    detail: `What ${APP_NAME} remembers about you, one file per memory, which you can search, open, delete or add to from another AI.`,
  },
  Skills: {
    detail: `The skills ${APP_NAME} can use, and making a new one.`,
  },
  Permissions: {
    detail: `Which folders and places on this computer ${APP_NAME} may use.`,
  },
  Activity: {
    detail: `Whether ${APP_NAME} keeps a history of what you do in it, whether chats can use it, and clearing it.`,
  },
  Storage: {
    detail:
      "Where your Instrument folder is, how this computer’s chats sync with it, and chats in it that can’t be opened.",
  },
  Computers: {
    detail: `The computers using your ${APP_NAME} folder, whether each is awake, and the scheduled chats each runs.`,
    shownWhen: "a second computer uses the Instrument folder",
  },
  About: {
    detail: `Which version of ${APP_NAME} you have, updates, what it sends when something goes wrong, the diagnostic log, the count of active users, the source and third-party licenses.`,
  },
  Labs: {
    detail: "Experimental features anyone can turn on before they’re released.",
    shownWhen: "a feature is in Labs",
  },
  Developer: {
    detail: "The API server, the release channel and feature flags.",
    developerOnly: true,
    shownWhen: "the app runs on Linux",
  },
};

/** The page a flag's switch is on: Labs for a flag in it, else Developer. */
export function featureTab(name: string): SettingsTab {
  const feature = FeatureNameSchema.safeParse(name);
  return feature.success && FEATURE_METADATA[feature.data].labs
    ? "Labs"
    : "Developer";
}

/** Whether a flag's switch is on Developer, whose settings are in its blue. */
export function isDeveloperFeature(feature: FeatureName | undefined): boolean {
  return feature !== undefined && featureTab(feature) === "Developer";
}

/** A tab's name as Settings shows it: its page's title where the tab is a part of Settings, its own name elsewhere. */
export function settingsTabTitle(tab: string): string {
  const section = tab.toLowerCase();
  return isSettingsSection(section) ? SETTINGS_SECTIONS[section] : tab;
}

// `Object.keys` widens the keys to `string`; they are the record's tabs.
const SETTINGS_TABS = Object.keys(SETTINGS_PAGES) as SettingsTab[];

/** The tab a part of Settings is, by its address's name: `activity` is the Activity tab. */
export function settingsTabOfSection(section: SettingsSection): SettingsTab {
  return (
    SETTINGS_TABS.find((tab) => tab.toLowerCase() === section) ?? "General"
  );
}

/**
 * Pages Settings had, by their address's name, and where their rows are now:
 * a page, or the first of their rows on one. Tabs, bookmarks and replies
 * earlier builds saved still name them (`/settings/support`).
 */
const FORMER_PAGES: Partial<Record<string, string>> = {
  dictation: "dictation-microphone",
  support: "About",
};

/**
 * Where a link's name for a setting lands: a page by its name in any case
 * (`memory`) or a name it had (`FORMER_PAGES`), a row or a label on one by
 * its id (`zoom`, `release-notes`), or a row a page draws from data
 * (`provider:<id>`). A name Settings has none of, from a reply older or newer
 * than this build, is searched for in its own words, so it still lands near
 * what it meant.
 */
export function settingsTargetOf(
  name: string,
):
  | { kind: "page"; tab: SettingsTab }
  | { kind: "row"; mark: string; tab: SettingsTab }
  | { kind: "search"; search: string } {
  const now = FORMER_PAGES[name.toLowerCase()] ?? name;
  const tab = SETTINGS_TABS.find(
    (page) => page.toLowerCase() === now.toLowerCase(),
  );
  if (tab) {
    return { kind: "page", tab };
  }
  const entry = SETTINGS_INDEX.find((row) => row.id === now);
  if (entry) {
    return {
      kind: "row",
      mark: "mark" in entry ? entry.mark : entry.id,
      tab: entry.tab,
    };
  }
  if (name.startsWith("provider:")) {
    return { kind: "row", mark: name, tab: "Providers" };
  }
  if (name.startsWith("feature:")) {
    return { kind: "row", mark: name, tab: featureTab(name.slice(8)) };
  }
  return { kind: "search", search: name.replaceAll(/[-_:]+/g, " ").trim() };
}

/** Where a setting is, as a person would say the way there: `Settings › General › Text size`. */
export function settingsPathOf(name: string): string {
  const target = settingsTargetOf(name);
  if (target.kind === "search") {
    return "Settings";
  }
  const entry = SETTINGS_INDEX.find((row) => row.id === name);
  return entry
    ? `Settings › ${settingsTabTitle(target.tab)} › ${entry.title}`
    : `Settings › ${settingsTabTitle(target.tab)}`;
}

export type SettingsMatch = {
  entry: SettingsEntry;
  /** Ranges to highlight in the page name drawn under a row's title. */
  pageRanges: null | number[];
  titleRanges: null | number[];
};

/**
 * Each word of a search has to appear as written, starting a word of what the
 * result shows: "pro" finds "Add provider" but not "Import".
 */
const fuzzy = boundedFuzzy({ interLft: 1, intraIns: 0 });

/**
 * Ranks entries against `query` by the text each result shows, its title and,
 * for a row, the page name under it, with the ranges to highlight in each. A
 * title match comes first, so "memory" opens with the Memory page and then
 * the rows on it.
 */
export function matchSettings(
  entries: SettingsEntry[],
  query: string,
): SettingsMatch[] {
  const needle = query.trim();
  if (!needle) {
    return [];
  }
  const fields = entries.map((entry) =>
    joinFuzzyFields([
      entry.title,
      entry.page ? "" : settingsTabTitle(entry.tab),
      entry.otherWords ?? "",
    ]),
  );
  const haystack = fields.map((field) => field.haystack);
  const indexes = fuzzy.filter(haystack, needle);
  if (!indexes || indexes.length === 0) {
    return [];
  }
  const info = fuzzy.info(indexes, haystack, needle);
  const ranked = fuzzy.sort(info, haystack, needle).flatMap((orderIdx) => {
    const index = info.idx[orderIdx] ?? -1;
    const entry = entries[index];
    const field = fields[index];
    if (!entry || !field) {
      return [];
    }
    const [titleRanges = null, pageRanges = null] = field.splitRanges(
      info.ranges[orderIdx] ?? null,
    );
    return [{ entry, pageRanges, titleRanges }];
  });
  // Stable, so uFuzzy's order holds among title matches and among the rest.
  return ranked.toSorted(
    (a, b) => Number(a.titleRanges === null) - Number(b.titleRanges === null),
  );
}
