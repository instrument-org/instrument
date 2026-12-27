import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  type FeatureName,
  FeatureNameSchema,
  type Features,
  FeaturesSchema,
  RETIRED_FEATURE_NAMES,
  type RetiredFeatureName,
} from "@/shared/features";
import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway/schemas";
import { APP_FLAVOR } from "@instrument-org/shared";
import {
  type PersonChoice,
  type WorkspaceConfig,
} from "@instrument-org/workspace/workspace-host-protocol";
import {
  DEFAULT_SEARCH_ENGINE,
  SearchEngineIdSchema,
} from "@/shared/search-engines";
import Store from "@/electron-main/stores/store";
import { createUnreadChoices } from "@/electron-main/stores/unread-choices";
import { omit } from "radashi";
import { z } from "zod";

// "unfocused" notifies only when Instrument is not the active window, and
// "needs-you" then only of a chat that waits on the person or broke off.
export const AgentCompletionNotificationModeSchema = z.enum([
  "always",
  "unfocused",
  "needs-you",
  "never",
]);

export type AgentCompletionNotificationMode = z.output<
  typeof AgentCompletionNotificationModeSchema
>;

/**
 * Every feature, off. A file with a flag missing would leave a switch bound
 * to it reading nothing where the type promises a boolean, so the switch
 * would render uncontrolled; parsed rather than built, so the keys come from
 * the one list of them.
 */
function featuresAllOff(): Features {
  return FeaturesSchema.parse(
    Object.fromEntries(FeatureNameSchema.options.map((name) => [name, false])),
  );
}

/** The retired flags a stored `features` has, as they were stored. */
function retiredFeaturesOf(
  stored: Record<string, unknown>,
): Partial<Record<RetiredFeatureName, boolean>> {
  const kept: Partial<Record<RetiredFeatureName, boolean>> = {};
  for (const name of RETIRED_FEATURE_NAMES) {
    const value = stored[name];
    if (typeof value === "boolean") {
      kept[name] = value;
    }
  }
  return kept;
}

/**
 * What a person chose for this workspace on this computer, kept in its
 * machine folder: another computer, or another person sharing the
 * workspace, makes choices of its own. Machine-wide choices are in
 * `machine/preferences.ts`.
 */
export const WorkspacePreferencesSchema = z.object({
  agentCompletionNotifications:
    AgentCompletionNotificationModeSchema.catch("unfocused"),
  // The sites ads and trackers load on anyway, by registrable domain.
  adBlockOffSites: z.array(z.string()).catch([]),
  // The schemes whose links in a reply or a Markdown file open their app on
  // a click without asking first, as URL protocols (`slack:`).
  alwaysOpenAppLinkSchemes: z.array(z.string()).catch([]),
  // Whether the app icon bounces in the Dock, or flashes in the taskbar,
  // when a chat asks something this computer has to answer while no window
  // of the app is in front; see `app-icon-attention.ts`.
  appIconBounce: z.boolean().catch(true),
  // Whether the app icon wears a badge while chats wait on this computer's
  // answer: their count in the Dock, a dot in the taskbar.
  appIconBadge: z.boolean().catch(true),
  // Whether ad blocking's shield shows in the browser's row.
  adBlockingPinned: z.boolean().catch(true),
  // Ads and trackers blocked in the in-app browser; see content-blocking.ts.
  blockAds: z.boolean().catch(true),
  // What was chosen for the model below when it was last started with.
  defaultModelChoice: ModelChoiceSchema.optional().catch(undefined),
  // The Instrument model the one below took the place of because the free
  // trial ended, which is the default again once a plan starts.
  defaultModelStandsInFor: AIGatewayModelURI.Schema.optional().catch(undefined),
  defaultModelURI: AIGatewayModelURI.Schema.optional().catch(undefined),
  // On from the start in a development run and in a preview, which are both
  // built to be looked into.
  developerMode: z
    .boolean()
    .catch(import.meta.env.DEV || APP_FLAVOR.kind === "preview"),
  /**
   * The experimental features the developer strip turns on. Here rather than
   * in a `features.json` of its own: a flag is one of the person's choices
   * for the workspace like the rest of these, and one file is one read, one
   * write and one event. Read flag by flag, so a file from a build with
   * fewer flags keeps the ones it has, and one this build does not know is
   * dropped, except a retired one an earlier build still reads
   * (`RETIRED_FEATURE_NAMES`), which every write keeps as it was stored.
   */
  features: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((stored) => ({
      ...FeaturesSchema.parse({
        ...featuresAllOff(),
        ...Object.fromEntries(
          Object.entries(stored).filter(
            ([name, value]) =>
              FeatureNameSchema.safeParse(name).success &&
              typeof value === "boolean",
          ),
        ),
      }),
      ...retiredFeaturesOf(stored),
    })),
  // Whether the app keeps a history of what the person does in it: the
  // action log, the browser history's visits and the files opened, and the
  // AI requests; see `mayKeepHistory` in the workspace's config.
  keepHistory: z.boolean().catch(true),
  // Chats may read what the person did in the app, from the action log in
  // the machine folder; see `mayShareActions` in the workspace's config.
  shareActionsWithChats: z.boolean().catch(true),
  // The bookmarks bar under a web page's address row, in every window,
  // brought out and put away from the View menu or the bar's own menu. Off,
  // it shows on the web's start alone.
  showBookmarksBar: z.boolean().catch(false),
  // Where words typed into the address field are searched.
  searchEngine: SearchEngineIdSchema.catch(DEFAULT_SEARCH_ENGINE),
  // Read once by the workspace, which keeps the choice in its own store
  // (`lib/settings/suggest-next-message.ts`), and kept as it was for a build
  // from before that. No default, which would read as a choice.
  suggestNextMessage: z.boolean().optional().catch(undefined),
  // A banner over a page on the web app of a service the directory lists,
  // offering to connect it; see `connect-banner.ts`.
  suggestApps: z.boolean().catch(true),
  // Words in the address field sent to the search engine as they are typed,
  // for what it would finish them as.
  suggestSearches: z.boolean().catch(true),
  theme: z.enum(["light", "dark", "system"]).catch("system"),
  // Browser extensions whose button the person took out of the browser's
  // row, by id; the rest show there.
  unpinnedExtensions: z.array(z.string()).catch([]),
  // Browser extensions the person chose to use without the desktop app that
  // refuses this browser, by id: their button opens them as they are.
  extensionsWithoutDesktopApp: z.array(z.string()).catch([]),
});

type WorkspacePreferences = z.output<typeof WorkspacePreferencesSchema>;

let STORE: null | Store<WorkspacePreferences> = null;
const unread = createUnreadChoices<WorkspacePreferences>([
  "keepHistory",
  "shareActionsWithChats",
]);

export const getWorkspacePreferences = (): Store<WorkspacePreferences> => {
  if (STORE === null) {
    const defaults = WorkspacePreferencesSchema.parse({});
    STORE = new Store<WorkspacePreferences>({
      cwd: workspaceMachineDir(),
      defaults,
      deserialize: (value) => {
        const stored = storeJson(value);
        unread.noteStored(stored);
        const parsed = WorkspacePreferencesSchema.safeParse(stored);

        if (parsed.success) {
          return parsed.data;
        }

        logger.error("Failed to parse workspace preferences", parsed.error);
        unread.noteUnread();

        return defaults;
      },
      name: "preferences",
    });

    STORE.onDidAnyChange((now, before) => {
      unread.noteChange(now, before);
      publisher.publish("preferences.updated", null);
    });
  }

  return STORE;
};

export function getDefaultModelURI(): AIGatewayModelURI.Type | undefined {
  return getWorkspacePreferences().get("defaultModelURI");
}

/**
 * Whether the app may add to a history of what the person does in it: only
 * where their choice was read, and is yes.
 */
export function keepsHistory(): boolean {
  return workspaceChoice("keepHistory") === true;
}

/**
 * Whether the person turned history off, so what is kept goes too. Not where
 * their choice was not read: nothing is added then, and nothing goes.
 */
export function isHistoryOff(): boolean {
  return workspaceChoice("keepHistory") === false;
}

/** A switch the host acts on, as the person left it, or that it was not read: its file can't be, or no workspace is open. */
export function workspaceChoice(
  key: "keepHistory" | "shareActionsWithChats",
): PersonChoice {
  try {
    return unread.choice(key, getWorkspacePreferences().get(key));
  } catch {
    return "not read";
  }
}

/** Whether the bookmarks bar is shown, as the workspace's preferences say. */
export function showsBookmarksBar(): boolean {
  return getWorkspacePreferences().get("showBookmarksBar");
}

/** Shows the bookmarks bar where it is hidden, and hides it where it is shown. */
export function toggleBookmarksBar(): void {
  getWorkspacePreferences().set("showBookmarksBar", !showsBookmarksBar());
}

export function isDeveloperMode() {
  return getWorkspacePreferences().get("developerMode");
}

/** The model the default stands in for until a plan starts, if it does. */
export function getDefaultModelStandsInFor():
  | AIGatewayModelURI.Type
  | undefined {
  return getWorkspacePreferences().get("defaultModelStandsInFor");
}

/**
 * Every change of the default, whoever makes it. One made without
 * `standsInFor` stays when a plan starts.
 */
export function setDefaultModelURI(
  modelURI: AIGatewayModelURI.Type,
  { standsInFor }: { standsInFor?: AIGatewayModelURI.Type } = {},
): void {
  const preferencesStore = getWorkspacePreferences();
  preferencesStore.set("defaultModelURI", modelURI);
  if (standsInFor) {
    preferencesStore.set("defaultModelStandsInFor", standsInFor);
  } else {
    preferencesStore.delete("defaultModelStandsInFor");
  }
}

/**
 * The stored default and what it stands in for, as the host reads and saves
 * it (`WorkspaceConfig.storedDefaultModel`).
 */
export const storedDefaultModel = {
  read: () => {
    const modelURI = getDefaultModelURI();
    const standsInFor = getDefaultModelStandsInFor();
    return {
      ...(modelURI && { modelURI }),
      ...(standsInFor && { standsInFor }),
    };
  },
  save: (modelURI, options) => {
    setDefaultModelURI(modelURI, options);
    return Promise.resolve();
  },
} satisfies NonNullable<WorkspaceConfig["storedDefaultModel"]>;

/** Every experimental feature and whether it is on, each by name. */
export function getWorkspaceFeatures(): Features {
  return FeaturesSchema.parse({
    ...featuresAllOff(),
    ...omit(getWorkspacePreferences().get("features"), RETIRED_FEATURE_NAMES),
  });
}

/** Turns one flag on or off, keeping the retired ones as they were stored. */
export function setWorkspaceFeature(
  feature: FeatureName,
  enabled: boolean,
): void {
  const preferences = getWorkspacePreferences();
  preferences.set("features", {
    ...getWorkspaceFeatures(),
    ...retiredFeaturesOf(preferences.get("features")),
    [feature]: enabled,
  });
}
