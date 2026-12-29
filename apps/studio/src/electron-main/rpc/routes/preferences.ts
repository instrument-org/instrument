import { forgetClosedPictures } from "@/electron-main/windows/closed-pictures";
import {
  allowProgramsWithoutSandbox,
  liveRead,
} from "@instrument-org/workspace/electron";
import { showAgentCompletionTestNotification } from "@/electron-main/lib/agent-completion-notifications";
import {
  notificationSettingsTarget,
  openNotificationSettings as openSystemNotificationSettings,
} from "@/electron-main/lib/notification-settings";
import {
  effectiveDefaultModelURI,
  saveDefaultModelAsPerson,
  storedDefaultModelURI,
} from "@/electron-main/lib/set-default-model";
import {
  effectiveImageModelURI,
  saveImageModelAsPerson,
} from "@/electron-main/lib/image-model";
import {
  effectiveVideoModelURI,
  saveVideoModelAsPerson,
} from "@/electron-main/lib/video-model";
import { getImageModelURI } from "@/electron-main/stores/workspace/image-model";
import { getVideoModelURI } from "@/electron-main/stores/workspace/video-model";
import { MediaModelResetSchema } from "@/shared/media-model";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { showPrivacyPaneSteps } from "@/electron-main/windows/privacy-pane-steps";
import { canRelaunch, relaunchApp } from "@/electron-main/lib/relaunch";
import { noteUpdateAsker } from "@/electron-main/lib/update-asker";
import { isNewerVersion } from "@/electron-main/lib/update-status";
import { opensAtLogin, setOpensAtLogin } from "@/electron-main/tray/login-item";
import { trayHostPresent } from "@/electron-main/tray/tray-host";
import {
  buildDefaultPlatformApiBaseUrl,
  platformApiBaseUrl,
} from "@/electron-main/platform-api/base-url";
import { base, devOnly } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  getMachinePreferences,
  MachinePreferencesSchema,
} from "@/electron-main/stores/machine/preferences";
import {
  getMachineState,
  setLastUpdateCheck,
} from "@/electron-main/stores/machine/state";
import {
  AgentCompletionNotificationModeSchema,
  getWorkspacePreferences,
  WorkspacePreferencesSchema,
} from "@/electron-main/stores/workspace/preferences";
import {
  addFavorite,
  type FavoriteChanges,
  removeFavorite,
} from "@/shared/favorite-places";
import { SearchEngineIdSchema } from "@/shared/search-engines";
import {
  offersAnyPlatformApiServer,
  PlatformApiServerSchema,
  platformApiServerLabel,
  resolvePlatformApiBaseUrl,
} from "@/shared/platform-api-server";
import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway";
import { APP_FLAVOR } from "@instrument-org/shared";
import { call, eventIterator } from "@orpc/server";
import { app } from "electron";
import { z } from "zod";

/** Both halves, as one settings screen reads them. */
const PreferencesSchema = WorkspacePreferencesSchema.extend(
  MachinePreferencesSchema.shape,
).extend({ lastUpdateCheck: z.number().optional() });

function getPreferencesData(): z.output<typeof PreferencesSchema> {
  return {
    ...getWorkspacePreferences().store,
    ...getMachinePreferences().store,
    lastUpdateCheck: getMachineState().get("lastUpdateCheck"),
  };
}

const setTheme = base
  .input(z.object({ theme: z.enum(["light", "dark", "system"]) }))
  .handler(({ input }) => {
    const preferencesStore = getWorkspacePreferences();
    preferencesStore.set("theme", input.theme);
  });

const setAgentCompletionNotifications = base
  .input(z.object({ mode: AgentCompletionNotificationModeSchema }))
  .handler(({ input }) => {
    const preferencesStore = getWorkspacePreferences();
    preferencesStore.set("agentCompletionNotifications", input.mode);
  });

/** Whether the app icon bounces, or flashes in the taskbar, when a chat needs an answer. */
const setAppIconBounce = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("appIconBounce", input.enabled);
  });

/** Whether the app icon wears a badge while chats need an answer. */
const setAppIconBadge = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("appIconBadge", input.enabled);
  });

const sendTestNotification = base
  .output(z.object({ supported: z.boolean() }))
  .handler(() => {
    return showAgentCompletionTestNotification();
  });

/** Whether this computer has notification settings the app can open. */
const canOpenNotificationSettings = base.output(z.boolean()).handler(
  async () =>
    (await notificationSettingsTarget({
      env: process.env,
      platform: process.platform,
    })) !== undefined,
);

const openNotificationSettings = base
  .output(z.object({ opened: z.boolean() }))
  .handler(async ({ context }) => {
    const opened = await openSystemNotificationSettings();
    if (opened) {
      showPrivacyPaneSteps(
        "Notifications",
        getCallingWindow(context.webContentsId),
      );
    }
    return { opened };
  });

/** The Files sidebar's Favorites section, changed by `change` and kept. */
function changeFavorites(change: (places: FavoriteChanges) => FavoriteChanges) {
  const store = getMachinePreferences();
  store.set("favoriteChanges", change(store.get("favoriteChanges")));
}

/**
 * Adds a folder to the Files sidebar's Favorites, or puts back a default
 * removed before; with `order`, the Favorites rows' paths as they stand after it, which
 * also moves a row already there.
 */
const addFavoritePlace = base
  .input(z.object({ order: z.array(z.string()).optional(), path: z.string() }))
  .handler(({ input }) => {
    changeFavorites((places) => addFavorite(places, input.path, input.order));
  });

/** Takes a place off the Files sidebar's Favorites section; a default is hidden until it is added again. */
const removeFavoritePlace = base
  .input(z.object({ path: z.string() }))
  .handler(({ input }) => {
    changeFavorites((places) => removeFavorite(places, input.path));
  });

/**
 * Lets the programs the agent runs go ahead with no sandbox on this
 * computer, where none holds them, or stops them again.
 */
const setRunProgramsWithoutSandbox = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("runProgramsWithoutSandbox", input.enabled);
    allowProgramsWithoutSandbox(input.enabled);
    publisher.publish("notices.updated", null);
  });

const setBlockAds = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("blockAds", input.enabled);
  });

/** Turns ad blocking off on one site, by the site the shield names, or back on. */
const setBlockAdsOnSite = base
  .input(z.object({ enabled: z.boolean(), site: z.string().min(1) }))
  .handler(({ input }) => {
    const preferences = getWorkspacePreferences();
    const others = preferences
      .get("adBlockOffSites")
      .filter((site) => site !== input.site);
    preferences.set(
      "adBlockOffSites",
      input.enabled ? others : [...others, input.site],
    );
  });

/** Shows or hides ad blocking's shield in the browser's row. */
const setAdBlockingPinned = base
  .input(z.object({ pinned: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("adBlockingPinned", input.pinned);
  });

/** Shows or hides the bookmarks bar in every window. */
const setShowBookmarksBar = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("showBookmarksBar", input.enabled);
  });

/** Keeps the app running behind its menu bar or tray icon once its windows are gone, or stops doing so. */
const setKeepRunning = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("keepRunning", input.enabled);
  });

/**
 * Whether the desktop has a tray to show the app's icon in, asked as
 * Settings shows Keep running: always off Linux.
 */
const trayHost = base.output(z.boolean()).handler(() => trayHostPresent());

/** Whether the system opens the app at login, as the system itself has it. */
const openAtLogin = base.output(z.boolean()).handler(() => opensAtLogin());

/** Has the system open the app at login, or stop doing so. */
const setOpenAtLogin = base
  .input(z.object({ enabled: z.boolean() }))
  .output(z.boolean())
  .handler(async ({ input }) => {
    await setOpensAtLogin(input.enabled);
    return opensAtLogin();
  });

/** Marks the offer to open the app at login as answered, so it shows no more. */
const setOpenAtLoginOffered = base.handler(() => {
  getMachinePreferences().set("openAtLoginOffered", true);
});

const setSuggestNextMessage = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("suggestNextMessage", input.enabled);
  });

/** Whether a banner over a service's web app offers to connect it. */
const setSuggestApps = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("suggestApps", input.enabled);
  });

/** Where words typed into the address field are searched. */
const setSearchEngine = base
  .input(z.object({ engine: SearchEngineIdSchema }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("searchEngine", input.engine);
  });

/** Whether the search engine suggests searches as words are typed. */
const setSuggestSearches = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("suggestSearches", input.enabled);
  });

/** Whether the app keeps a history of what the person does in it. */
const setKeepHistory = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(async ({ input }) => {
    getWorkspacePreferences().set("keepHistory", input.enabled);
    if (!input.enabled) {
      await forgetClosedPictures();
    }
  });

/** Whether chats may read what the person did in the app. */
const setShareActionsWithChats = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("shareActionsWithChats", input.enabled);
  });

/** Whether chats are told the country the computer is set to. */
const setShareRegionWithChats = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getWorkspacePreferences().set("shareRegionWithChats", input.enabled);
  });

const setDeveloperMode = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    const preferencesStore = getWorkspacePreferences();
    preferencesStore.set("developerMode", input.enabled);
  });

/** Whether the notices check counts this copy among those in use. */
const setCountActiveUsers = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("countActiveUsers", input.enabled);
  });

/** Turned back on, the update already found starts downloading. */
const setDownloadUpdatesAutomatically = base
  .input(z.object({ on: z.boolean() }))
  .handler(async ({ context, input }) => {
    getMachinePreferences().set("downloadUpdatesAutomatically", input.on);
    if (input.on) {
      await context.appUpdater.checkForUpdates();
    }
  });

const setReleaseChannel = base
  .input(z.object({ channel: z.enum(["latest", "beta", "alpha"]).optional() }))
  .handler(({ context, input }) => {
    const preferencesStore = getMachinePreferences();
    if (input.channel === undefined) {
      preferencesStore.delete("releaseChannel");
    } else {
      preferencesStore.set("releaseChannel", input.channel);
    }
    setLastUpdateCheck();
    noteUpdateAsker(undefined);
    return context.appUpdater.checkForUpdates({ notify: true });
  });

/**
 * The platform API server this process talks to, settled at startup, and
 * what the window calls it: nothing for production.
 */
const platformApiServer = base
  .output(z.object({ baseUrl: z.string(), label: z.string().optional() }))
  .handler(() => {
    const baseUrl = platformApiBaseUrl();
    return { baseUrl, label: platformApiServerLabel(baseUrl) };
  });

/**
 * Point this computer at another platform API server, which takes a restart.
 * A choice that is the build's own server is kept as no choice, so the build
 * decides again after an update. Local and typed-in servers are offered to a
 * development build alone.
 */
const setPlatformApiServer = devOnly
  .input(z.object({ server: PlatformApiServerSchema }))
  .handler(async ({ errors, input }) => {
    const buildDefault = buildDefaultPlatformApiBaseUrl();
    const baseUrl = resolvePlatformApiBaseUrl({
      buildDefault,
      choice: input.server,
      flavor: APP_FLAVOR,
    });
    const offered =
      input.server === "production" ||
      input.server === "staging" ||
      offersAnyPlatformApiServer(APP_FLAVOR);
    if (!offered) {
      throw errors.UNAUTHORIZED({
        message: "This build connects to production or staging only",
      });
    }
    const choose = () => {
      const store = getMachinePreferences();
      if (baseUrl === buildDefault) {
        store.delete("platformApiServer");
      } else {
        store.set("platformApiServer", input.server);
      }
    };
    // A build that cannot restart itself talks to the chosen server the next
    // time it is started by hand.
    if (!canRelaunch()) {
      choose();
      return { outcome: "unsupported" as const };
    }
    return { outcome: await relaunchApp({ beforeRestart: choose }) };
  });

/**
 * A check for updates the person asked for: the app menu, the command menu,
 * Settings, What's new, the update pill, or an `update` link. Every one runs
 * as `checkForUpdates({ notify: true })`, the one path that marks a check as
 * asked, which the release feed answers with the newest release whatever
 * its gradual rollout says. `inline` is a check whose place shows it
 * itself (Settings, What's new, the pill), so no window follows it in a
 * toast. `version` is the release an `update` link names: a copy already on
 * it or later checks nothing, and answers with the version it has.
 */
const checkForUpdates = base
  .input(
    z
      .object({
        inline: z.boolean().optional(),
        version: z.string().optional(),
      })
      .optional(),
  )
  .handler(async ({ context, input }) => {
    const installed = app.getVersion();
    if (
      input?.version !== undefined &&
      !isNewerVersion({ baseline: installed, candidate: input.version })
    ) {
      return { installed };
    }
    setLastUpdateCheck();
    noteUpdateAsker(input?.inline === true ? undefined : context.webContentsId);
    await context.appUpdater.checkForUpdates({ notify: true });
    return undefined;
  });

const quitAndInstall = base.handler(({ context }) => {
  return context.appUpdater.quitAndInstall();
});

const getAppVersion = base.handler(() => {
  return { version: app.getVersion() };
});

const setDefaultModelURI = base
  .input(
    z.object({
      /** What was chosen for it, for the next new chat to open with. */
      choice: ModelChoiceSchema.optional(),
      modelURI: AIGatewayModelURI.Schema,
      /** The Instrument model this one stands in for until a plan starts. */
      standsInFor: AIGatewayModelURI.Schema.optional(),
    }),
  )
  .handler(async ({ input }) => {
    const changed = await saveDefaultModelAsPerson(input.modelURI, {
      standsInFor: input.standsInFor,
    });
    const preferencesStore = getWorkspacePreferences();
    if (input.choice) {
      preferencesStore.set("defaultModelChoice", input.choice);
    } else {
      preferencesStore.delete("defaultModelChoice");
    }
    // Every message sent from a new chat, and every pick in a chat's model
    // picker, saves its model here; the action log keeps only a save that
    // changed it.
    return { changed };
  });

/**
 * Saves the image model the person picked in Settings, the one every chat
 * makes images with, and answers whether that changed it.
 */
const setImageModelURI = base
  .input(z.object({ modelURI: AIGatewayModelURI.Schema }))
  .handler(({ input }) => ({
    changed: saveImageModelAsPerson(input.modelURI),
  }));

/** The same for the video model. */
const setVideoModelURI = base
  .input(z.object({ modelURI: AIGatewayModelURI.Schema }))
  .handler(({ input }) => ({
    changed: saveVideoModelAsPerson(input.modelURI),
  }));

/** The streams of one media model setting, the image model's or the video model's. */
function mediaModelLive({
  effectiveURI,
  storedURI,
  topic,
}: {
  effectiveURI: () => AIGatewayModelURI.Type | undefined;
  storedURI: () => AIGatewayModelURI.Type | undefined;
  topic: "image-model" | "video-model";
}) {
  return {
    /**
     * The model used: the stored one, or with none stored, the one the next
     * use would store.
     */
    effective: base
      .output(eventIterator(AIGatewayModelURI.Schema.optional()))
      .handler(async function* ({ signal }) {
        yield* liveRead({
          changes: [
            publisher.subscribe(`${topic}.updated`, { signal }),
            publisher.subscribe("provider-config.updated", { signal }),
            publisher.subscribe("session.apiBearerToken.updated", { signal }),
          ],
          read: () => Promise.resolve(effectiveURI()),
        });
      }),
    /** Each time it is cleared with the connection it was on. */
    reset: base
      .output(eventIterator(MediaModelResetSchema))
      .handler(async function* ({ signal }) {
        yield* publisher.subscribe(`${topic}.reset`, { signal });
      }),
    /** The model with nothing standing in for one not stored. */
    stored: base
      .output(eventIterator(AIGatewayModelURI.Schema.optional()))
      .handler(async function* ({ signal }) {
        yield* liveRead({
          changes: [publisher.subscribe(`${topic}.updated`, { signal })],
          read: () => Promise.resolve(storedURI()),
        });
      }),
  };
}

const imageModelLive = mediaModelLive({
  effectiveURI: effectiveImageModelURI,
  storedURI: getImageModelURI,
  topic: "image-model",
});
const videoModelLive = mediaModelLive({
  effectiveURI: effectiveVideoModelURI,
  storedURI: getVideoModelURI,
  topic: "video-model",
});

const get = base.output(PreferencesSchema).handler(() => {
  return getPreferencesData();
});

/** What moves the default model: the choice itself, and the connections and the sign-in it runs on. */
function defaultModelChanges(signal: AbortSignal | undefined) {
  return [
    publisher.subscribe("preferences.updated", { signal }),
    publisher.subscribe("provider-config.updated", { signal }),
    publisher.subscribe("session.apiBearerToken.updated", { signal }),
  ];
}

const live = {
  defaultModelChoice: base
    .output(eventIterator(ModelChoiceSchema.optional()))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("preferences.updated", { signal })],
        read: () =>
          Promise.resolve(getWorkspacePreferences().get("defaultModelChoice")),
      });
    }),
  defaultModelURI: base
    .output(eventIterator(AIGatewayModelURI.Schema.optional()))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: defaultModelChanges(signal),
        read: effectiveDefaultModelURI,
      });
    }),
  /** The same with nothing standing in for a default not stored. */
  storedDefaultModelURI: base
    .output(eventIterator(AIGatewayModelURI.Schema.optional()))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: defaultModelChanges(signal),
        read: storedDefaultModelURI,
      });
    }),
  imageModelReset: imageModelLive.reset,
  imageModelURI: imageModelLive.effective,
  storedImageModelURI: imageModelLive.stored,
  storedVideoModelURI: videoModelLive.stored,
  videoModelReset: videoModelLive.reset,
  videoModelURI: videoModelLive.effective,
  get: base.handler(async function* ({ context, signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("preferences.updated", { signal })],
      read: () => call(get, {}, { context, signal }),
    });
  }),
};

export const preferences = {
  canOpenNotificationSettings,
  checkForUpdates,
  get,
  getAppVersion,
  live,
  openAtLogin,
  openNotificationSettings,
  addFavoritePlace,
  platformApiServer,
  quitAndInstall,
  sendTestNotification,
  setAgentCompletionNotifications,
  setAdBlockingPinned,
  setAppIconBadge,
  setAppIconBounce,
  setBlockAds,
  setBlockAdsOnSite,
  setCountActiveUsers,
  setRunProgramsWithoutSandbox,
  setDefaultModelURI,
  setDeveloperMode,
  setImageModelURI,
  setVideoModelURI,
  setDownloadUpdatesAutomatically,
  setKeepRunning,
  setOpenAtLogin,
  setOpenAtLoginOffered,
  setPlatformApiServer,
  setReleaseChannel,
  setKeepHistory,
  setShareActionsWithChats,
  setShareRegionWithChats,
  setShowBookmarksBar,
  setSearchEngine,
  setSuggestApps,
  setSuggestNextMessage,
  setSuggestSearches,
  setTheme,
  removeFavoritePlace,
  trayHost,
};
