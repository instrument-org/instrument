export const AI_GATEWAY_API_PATH = "/ai-gateway";
export const APP_NAME = "Instrument";
export const APP_NAME_SLUG = "instrument";
export const APP_UPDATER_CACHE_DIR_NAME = `${APP_NAME_SLUG}-desktop-updater`;
// Set by the Preview build workflow, and inlined into every bundle at build
// time. A preview is a separately installed copy of the app with an identity of
// its own: bundle id, product name, protocol, and so userData folder, keychain
// item, and macOS privacy grants. Its first launch is a real first launch, on a
// machine that already runs Instrument. Copy keeps saying APP_NAME, so what the
// user reads matches what ships.
/**
 * Which kind of build this is, settled when it is built. Everything that tells
 * a preview or a development run apart from the app people install (its name,
 * identity, icon, defaults, and what it leaves out) reads this.
 */
export type AppFlavor =
  | { kind: "development" }
  | { kind: "preview"; name: string }
  | { kind: "release" };
/**
 * The flavor a build environment makes. The bundles call it once with their
 * inlined values (`APP_FLAVOR`); build tooling that writes something the
 * bundles must agree with calls it with the same values it gives them.
 */
export function appFlavorOf({
  nodeEnv,
  previewName = "",
}: {
  nodeEnv: string | undefined;
  previewName: string | undefined;
}): AppFlavor {
  const name = previewSlugOf(previewName);
  if (name) {
    return { kind: "preview", name };
  }
  return nodeEnv === "development"
    ? { kind: "development" }
    : { kind: "release" };
}
const PREVIEW_SLUG_LENGTH = 40;

/** A preview name as a flavor carries it: lowercase letters, digits, and dashes. */
function previewSlugOf(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, PREVIEW_SLUG_LENGTH);
}

/**
 * The name a preview build is made under (`preview.yml`): the requested name
 * as a slug, cut so the run number still fits after it, so each rebuild of a
 * branch is a first launch of its own. Empty when the name has no letters or
 * digits in it.
 */
export function previewBuildNameOf(name: string, runNumber: number): string {
  const slug = previewSlugOf(name);
  if (!slug) {
    return "";
  }
  const suffix = `-${runNumber}`;
  const head = slug
    .slice(0, PREVIEW_SLUG_LENGTH - suffix.length)
    .replace(/-+$/, "");
  return `${head}${suffix}`;
}

// Read as written, not through a helper taking `process.env`: the bundlers
// replace these two expressions with literals, and the renderer has no
// `process` to read anything else from.
export const APP_FLAVOR: AppFlavor = appFlavorOf({
  nodeEnv: process.env.NODE_ENV,
  previewName: process.env.INSTRUMENT_PREVIEW_NAME,
});
// What the OS calls the app: the bundle on disk, the userData folder, the
// keychain's Safe Storage item, and the name on its privacy prompts.
export const APP_PRODUCT_NAME =
  APP_FLAVOR.kind === "preview"
    ? `${APP_NAME} Preview (${APP_FLAVOR.name})`
    : APP_NAME;
/**
 * The one URL scheme a flavor registers: what the OS hands deep links to, and
 * what the app serves its own files, icons, and vendored assets from.
 */
export function appProtocolOf(flavor: AppFlavor): string {
  switch (flavor.kind) {
    case "development":
      return `${APP_NAME_SLUG}-local`;
    case "preview":
      return `${APP_NAME_SLUG}-preview-${flavor.name}`;
    case "release":
      return APP_NAME_SLUG;
  }
}
export const APP_PROTOCOL = appProtocolOf(APP_FLAVOR);
export const APP_EXECUTABLE = "instrument";
export const APP_CLIENT_NAME_STUDIO = `${APP_NAME_SLUG}-studio`;
// The macOS bundle identifier, which is also electron-builder's `appId` on
// macOS and Linux and what LaunchServices and the Notifications settings
// know the app by.
export const APP_BUNDLE_ID =
  APP_FLAVOR.kind === "preview"
    ? `com.oldhabit.instrument.preview.${APP_FLAVOR.name}`
    : "com.oldhabit.instrument";
/**
 * The Debian package's update installer: a script in the app's resources that
 * pkexec runs as root to install a downloaded update, and the polkit action
 * whose message the password prompt shows for it.
 */
export const DEB_UPDATE_INSTALLER = {
  action: `${APP_BUNDLE_ID}.install-update`,
  file: "install-update",
};
/**
 * What Windows knows the app by: the AppUserModelID the app gives itself and
 * its shortcuts carry, which toasts are matched by, and electron-builder's
 * `appId` there, which the NSIS installer keys its uninstall entry on. It
 * keeps the identifier from before the Mac's changed: the shortcuts an
 * existing install made carry it, and an NSIS build with another would
 * install beside the copy it updates.
 */
export const WINDOWS_APP_USER_MODEL_ID =
  APP_FLAVOR.kind === "preview"
    ? `com.finalpoint.instrument.preview.${APP_FLAVOR.name}`
    : "com.finalpoint.instrument";

export const APP_REPO_NAME = "instrument";
export const GITHUB_ORG = "instrument-org";
export const APP_REPO_URL = `https://github.com/${GITHUB_ORG}/${APP_REPO_NAME}`;
export const APP_DOMAIN = "instrument.work";
/**
 * The domain the website, the API, the update feeds and the icon service had
 * before instrument.work. Its API, releases and icons hosts still answer, for
 * builds made before the move, and its web pages redirect to instrument.work.
 * The app reads it to accept links and media on it, to carry over what an
 * earlier build kept under it (sign-ins), and where an identity must not
 * change (the agent's commit address, the OAuth client id, model providers'
 * attribution).
 */
export const LEGACY_APP_DOMAIN = "tryinstrument.com";
export const APP_URL = `https://${APP_DOMAIN}`;
/**
 * The address model providers credit the app's requests to. OpenRouter's app
 * rankings are keyed by it, so it stays on the earlier domain.
 */
export const ATTRIBUTION_URL = `https://${LEGACY_APP_DOMAIN}`;
// Where a shared page is hosted, each at `https://<id>.instrument.page/`.
export const PAGES_DOMAIN = "instrument.page";
export const RELEASE_NOTES_URL = `${APP_REPO_URL}/releases`;
// What Settings › Permissions links to on Windows, where programs the agent
// runs are not yet held to the list. Kept to this one constant so the link
// can move behind a redirect on the website.
export const WINDOWS_SANDBOX_URL = `${APP_REPO_URL}/blob/main/docs/architecture/windows-sandbox.md`;
// What the sandbox-off warning on macOS and Linux links to, written for the
// person who sees it.
export const SANDBOX_OFF_URL = `${APP_REPO_URL}/blob/main/docs/architecture/native-sandbox-off.md`;
// What the notice for web pages running without Chromium's sandbox links to.
export const BROWSER_SANDBOX_OFF_URL = `${SANDBOX_OFF_URL}#when-web-pages-have-no-sandbox`;
export const SUPPORT_URL = `https://${APP_DOMAIN}/support`;
// Where customers ask for help, as the website names it.
export const SUPPORT_EMAIL = `support@${APP_DOMAIN}`;
// The company that publishes the app, as its copyright line names it.
export const COMPANY_NAME = "Old Habit Software, LLC";
export const MANUAL_DOWNLOAD_URL = `${APP_URL}/download`;
export const AI_GATEWAY_API_KEY_NOT_NEEDED = "NOT_NEEDED";
export const RELEASES_BUCKET_URL = `https://releases.${APP_DOMAIN}`;
/**
 * Where the Mac app reads its update feeds and zips. Every Mac build before
 * the bundle identifier changed reads the bucket's root, and Squirrel.Mac
 * refuses an update with another identifier, so those feeds stay at the last
 * build with the old one and the builds after it read this folder alone.
 */
export const MAC_UPDATE_FEED_URL = `${RELEASES_BUCKET_URL}/mac`;
/**
 * The Ed25519 public keys the Linux app trusts to have signed an update feed,
 * each in base64 SPKI form. An update is installed when any one of them signed
 * its feed, so a spare listed here can take over later.
 *
 * Installed builds keep the list they shipped with, and refuse every update
 * once no key on it signs the feeds. Add a key and release with it well before
 * signing with it alone (docs/architecture/releasing.md#the-linux-feed-key).
 *
 * The release fails while this is empty, and a build made without it installs
 * a Linux update whose feed nobody signed.
 */
export const UPDATE_FEED_PUBLIC_KEYS: readonly string[] = [
  // Signs the feeds.
  "MCowBQYDK2VwAyEAUHCdnM53/yG+7EharHIhoSlKV9eKNZGAP8ETv2FMlrA=",
  // The spare, whose private half is only in the password manager.
  "MCowBQYDK2VwAyEAUXbxN1hBptRyr2kWg+1psn/CDUahYTmqyDkFsprh2nA=",
];
/**
 * The release bucket's folder of What's new pictures and videos, on both
 * domains: release notes name the earlier one, which every build reads.
 */
export const WHATS_NEW_MEDIA_URLS = [
  `${RELEASES_BUCKET_URL}/whats-new/`,
  `https://releases.${LEGACY_APP_DOMAIN}/whats-new/`,
];
/**
 * What Velopack knows the Windows app by: the folder it installs into under
 * %LOCALAPPDATA%, its uninstall entry, and the names of its packages and
 * Setup in the update feed. A preview's is its own, as its identity is.
 */
export const APP_VELOPACK_ID =
  APP_FLAVOR.kind === "preview"
    ? `${APP_NAME_SLUG}-preview-${APP_FLAVOR.name}`
    : APP_NAME;
// The Windows update feed, beside electron-updater's manifests.
export const VELOPACK_FEED_URL = `${RELEASES_BUCKET_URL}/velopack`;
/**
 * The subjects a Windows executable Instrument ships may be signed under. The
 * certificate has been issued in both casings, so a comparison folds case.
 * Finalpoint, LLC is the company's earlier name, which the certificate is
 * issued under until it is reissued as Old Habit Software, LLC; an installed
 * build accepts an update only from a publisher it already lists, so both stay.
 */
export const WINDOWS_PUBLISHER_NAMES = [
  "Finalpoint, LLC",
  "FINALPOINT, LLC",
  "Old Habit Software, LLC",
  "OLD HABIT SOFTWARE, LLC",
];

/**
 * What the packaged app carries under its resources folder beside the asar,
 * by the name the builder copies it to and the app reads it from. Named here
 * because the builder config and the readers in the app and the workspace
 * package are the only things that have to agree, and a build fails on none
 * of them when they do not.
 */
export const PACKAGED_RESOURCES = {
  /** The `instrument-org/skills` checkout, the submodule in development. */
  registry: "registry",
  /** The skills the workspace package ships. */
  systemSkills: "system-skills",
  /** The app directory's icons, from the workspace package. */
  directoryIcons: "directory-icons",
  /** The Mac bridge's binaries (`MAC_BRIDGE_FILES`). */
  bin: "bin",
  /** The demos Getting started copies into its project's folder, from Studio's `getting-started/pages`. */
  gettingStartedPages: "getting-started-pages",
} as const;

/**
 * The notification sounds a Mac build carries at the top of its resources
 * folder, where macOS finds a notification's sound by its file name.
 */
export const NOTIFICATION_SOUNDS = {
  /** A chat waits on the person: two woodblock knocks, a pause, and two again. */
  ask: "notification-ask.aiff",
  /** A chat finished: three quick woodblock knocks, climbing. */
  done: "notification-done.aiff",
} as const;

/** The tab groups a computer has open, in its own `.instrument/devices/<device>/`. */
export const TAB_GROUPS_FILE_NAME = "tab-groups.json";

/** The files the Mac helper build produces, by the names the app loads them under. */
export const MAC_BRIDGE_FILES = {
  helper: "instrument-mac",
  module: "instrument-mac.node",
  seatbelt: "instrument-seatbelt",
  /** Starts the records copier with downloading on read off (`native/mac-helper/records-copier`). */
  recordsCopier: "instrument-records-copier",
} as const;
/**
 * The helper a Mac build runs at launch, before anything reads the
 * keychain's Safe Storage item: it puts the item back from the stash a 2.x
 * build's handoff left, and says whether this app can read the item without
 * the keychain asking (native/mac-helper/keychain-check). It sits beside the
 * app's executable in `Contents/MacOS`, signed with the app's own identifier.
 */
export const MAC_KEYCHAIN_CHECK = "instrument-keychain-check";
export const PRIVATE_FOLDER_NAME = `.instrument`;

/**
 * What this computer keeps for one workspace, in a folder of its own named by
 * the workspace's local id and outside the workspace: what is secret, means
 * something only on this computer, or is rebuilt here, so the workspace
 * folder never carries it to another one. Named here because the app and the
 * agent's package both reach into it.
 */
export const WORKSPACE_MACHINE_ENTRIES = {
  /**
   * What the person did in the app, a JSON Lines file per local day
   * (`actions/<YYYY-MM-DD>.jsonl`), the oldest days dropped past a size
   * cap: what happens on this computer alone, and never travels with the
   * workspace.
   */
  actions: "actions",
  /** The local servers of connected apps, as installed. */
  appServers: "app-servers",
  /**
   * The apps this computer set up that have not connected yet, and the
   * services the person means to set up here: a store shaped like the
   * workspace's `apps` (`local-apps/<device>/apps.jsonl`), never synced. An app
   * moves to the workspace's store once it connects.
   */
  localApps: "local-apps",
  /**
   * What macOS last allowed the app of the Mac apps it asks about, so one
   * that is closed, which macOS says nothing of, is still known to be allowed.
   */
  macosAllowed: "macos-allowed.json",
  /**
   * Folders that moved on this computer whose bookmarks are not yet written
   * where they went, taken off once they are.
   */
  bookmarkMoves: "bookmark-moves.json",
  /** The Chromium profiles of the app and its browser, history, page pictures, downloads. */
  browser: "browser",
  /**
   * The config folder our copy of Claude Code runs with, holding the Claude
   * subscription it is signed in to. Beside `keys` because it is one, and
   * per workspace for the same reason every other sign-in is.
   */
  claudeAccount: "claude-account",
  /**
   * The config folders of every Claude account after the first, one per
   * account (`claude-accounts/claude-account-<suffix>/`), each kept like
   * `claudeAccount`.
   */
  claudeAccounts: "claude-accounts",
  /**
   * How much of each of those accounts' plans was used when last read here,
   * so a launch shows it before the next read.
   */
  claudeUsage: "claude-usage.json",
  /**
   * `workspace.db`: the index of the workspace's chats and of every
   * device's activity log, rebuilt from the workspace whenever it is missing.
   */
  database: "workspace.db",
  /**
   * When the agent last offered to send the team a problem it found, so
   * offers stay days apart across every chat.
   */
  feedbackOffers: "feedback-offers.json",
  /**
   * When a chat last got the card asking how it went, so cards stay days
   * apart across every chat.
   */
  ratingCards: "rating-cards.json",
  /** Provider keys, the account sign-in, ChatGPT accounts, app credentials and connections. */
  keys: "keys",
  /**
   * The local copy of the workspace's records, laid out like its
   * `.instrument/` (`records/chats/<id>/…`, `records/devices/<device>/…`):
   * what the app reads and writes, sent to the workspace folder and taken
   * in from it by the copier (`local-records/copier.ts`), with the chats it
   * is still bringing in (`arriving/`) and the ones trashed here it has yet
   * to take out of the folder (`trashed/`).
   */
  records: "records",
  /**
   * What a 1.x upgrade set aside rather than delete (1.x projects and empty
   * tasks, the records of the tasks it made into chats, the empty databases
   * chats held), made by the builds up to 3.1.17.
   */
  upgradeLeftovers: "1.x-upgrade-leftovers",
  /**
   * The launch making the workspace's pending move, held until it has the
   * workspace open, so a second launch at once waits for it rather than
   * moving the same records.
   */
  moveLock: "move.lock",
  /**
   * Where each file a 1.x task handed over in its `output/` went in the
   * Files folder, by chat id and the path the chat's messages name it by,
   * so a file card in a chat made from one opens it there.
   */
  movedOutputs: "moved-outputs.json",
  /**
   * The moves a launch step is about to make of folders the app stored paths
   * into, kept until the paths are written where they went
   * (`rewriteStoredPaths`), so a launch cut off between the two leaves them
   * for the next one to write. A move made in Files is kept here
   * too, until the workspace's host has written it into the permissions.
   */
  storedPathMoves: "stored-path-moves.json",
  /** The process that has the workspace open. */
  openMark: "open.pid",
  /**
   * The id of the workspace this folder belongs to, so a local id another
   * workspace had before never hands this one that one's data.
   */
  owner: "owner.json",
  /**
   * The image model as builds before `agentState` had it kept it, read once
   * from here (`model-picks.ts` in the workspace package) and left as it is
   * for such a build opened again.
   */
  imageModel: "image-model.json",
  /** The video model, as `imageModel`. */
  videoModel: "video-model.json",
  /**
   * The videos AI providers are making for this computer's chats, by the call
   * that asked for each, from before it is asked for until its chat is told
   * what came of it (`lib/chat/video-jobs.ts` in the workspace package).
   */
  videoJobs: "video-jobs.json",
  /**
   * What the workspace last knew on this computer of a choice in its
   * `settings` store, for until the store is read
   * (`lib/settings/suggest-next-message.ts` in the workspace package), and
   * the models this computer uses, whoever chose them (`model-picks.ts` there).
   */
  agentState: "agent-state.json",
  /** Settings › Permissions, whose folder rules name this computer's paths. */
  permissions: "permissions.json",
  /**
   * What the person chose for the workspace on this computer: theme,
   * developer mode, notifications, the experimental flags.
   */
  preferences: "preferences.json",
  /**
   * Each project's folders on this computer, by its id, the primary one
   * first. Paths on this computer, so never synced, and apart from
   * `permissions.json`, which Reset Permissions replaces whole.
   */
  projectFolders: "project-folders.json",
  /**
   * The skills folders in places macOS guards (a `~/.claude/skills` linked
   * into Documents) the person loaded on this computer, which later passes
   * read without asking again.
   */
  skillFolders: "skill-folders.json",
  /** What the app remembers about the workspace on this computer. */
  state: "state.json",
  /**
   * The batches of draft ops a window sent before the drafts were open, and
   * the drafts a quit could not save, in `waiting-ops/drafts/`, kept until a
   * launch has applied them (`electron-main/lib/waiting-batches.ts`).
   */
  waitingOps: "waiting-ops",
  /** The window's size and place, and where the person left off in it. */
  window: "window",
  /**
   * The name of the workspace's folder in `~/.instrument/work/`, settled the
   * first time the workspace opens on this computer and kept here, so a
   * workspace renamed or moved keeps its chats' work.
   */
  workFolders: "work-folders.json",
  /**
   * A file as the person edited it and has not saved, one for each path, for
   * the next time they open it (`electron-main/lib/unsaved-edits.ts`).
   */
  unsavedEdits: "unsaved-edits",
  /**
   * The process keeping this computer awake for a chat, and until when: what
   * a later change or an Undo finds it by. Gone while nothing does.
   */
  stayAwake: "stay-awake.json",
} as const;

/**
 * What a flavor calls the two folders it keeps in the person's home folder:
 * `instrument`, its Instrument folder (where finished work goes while the
 * workspace is kept in the app's own data, and the folder offered when the
 * person picks one), and `data`, its own data (`HOME_DATA_ENTRIES`). Each
 * flavor has its own pair, so a development run or a preview never writes
 * into the folders of the app people install, nor finds its workspace there
 * to open. Every preview shares one pair, so a rebuild makes no new folders.
 */
export function homeFoldersOf(flavor: AppFlavor): {
  data: string;
  instrument: string;
} {
  switch (flavor.kind) {
    case "development":
      return {
        data: `${PRIVATE_FOLDER_NAME}-dev`,
        instrument: `${APP_NAME} Dev`,
      };
    case "preview":
      return {
        data: `${PRIVATE_FOLDER_NAME}-preview`,
        instrument: `${APP_NAME} Preview`,
      };
    case "release":
      return { data: PRIVATE_FOLDER_NAME, instrument: APP_NAME };
  }
}
export const HOME_FOLDERS = homeFoldersOf(APP_FLAVOR);
/**
 * Every flavor's own data folder in the home folder, none of which can be or
 * hold an Instrument folder, whichever flavor is asking.
 */
export const HOME_DATA_FOLDER_NAMES = (
  [
    { kind: "development" },
    { kind: "preview", name: "" },
    { kind: "release" },
  ] satisfies AppFlavor[]
).map((flavor) => homeFoldersOf(flavor).data);

/**
 * What the app keeps in the person's home folder, in its flavor's data
 * folder (`HOME_FOLDERS.data`, `~/.instrument/` for the app people install):
 * what the agent made for the person, in a folder they can find, apart from
 * the app's own data.
 */
export const HOME_DATA_ENTRIES = {
  /**
   * Each chat's work folder, `work/<workspace>/<chat id>/`: where its
   * agent's shell starts and what it makes lands. `<workspace>` is a
   * readable name the workspace's machine folder records
   * (`WORKSPACE_MACHINE_ENTRIES.workFolders`). Its records stay in the
   * workspace.
   */
  work: "work",
} as const;

// 47xxx-48xxx range: above WSL2/Hyper-V exclusion bands (~4k-10k) and below
// the OS ephemeral range (49152+). Env suffixes (prod/dev/test) allow all
// three to run side-by-side.
export const PORTS = {
  appsServer: {
    dev: 48_300,
    prod: 48_100,
    test: 48_500,
  },
  authCallback: {
    dev: 47_783,
    prod: 47_893,
  },
  electronDebug: 48_160,
} as const;

const OUR_MODELS_GROUP_ID = "instrument";

export const OUR_MODELS = {
  author: OUR_MODELS_GROUP_ID,
  cacheIdentifier: OUR_MODELS_GROUP_ID,
  image: {
    // Should technically be a ProviderId, but that's defined in the ai-gateway package
    id: `${OUR_MODELS_GROUP_ID}/auto-image`,
    // What the image card calls Instrument's image model, under OpenAI's
    // mark: the name people know it by.
    name: "ChatGPT images",
  },
  prefix: OUR_MODELS_GROUP_ID,
  providerType: OUR_MODELS_GROUP_ID,
  text: {
    // Should technically be a ProviderId, but that's defined in the ai-gateway package
    id: `${OUR_MODELS_GROUP_ID}/auto`,
  },
} as const;

/**
 * Instrument's image models, as Settings › Image model lists them: Auto,
 * which the API routes and which is Instrument's default, then the models it
 * pins. Named without versions: the API moves a pinned model to its newer
 * version under the same id. `maker` is the author slug whose mark the
 * picker shows.
 */
export const OUR_IMAGE_MODELS = {
  auto: { id: OUR_MODELS.image.id, maker: OUR_MODELS.author, name: "Auto" },
  chatgpt: {
    id: `${OUR_MODELS_GROUP_ID}/chatgpt-image`,
    maker: "openai",
    name: "ChatGPT images",
  },
  nanoBanana: {
    id: `${OUR_MODELS_GROUP_ID}/nano-banana`,
    maker: "google",
    name: "Nano Banana",
  },
} as const;

export const OUR_PROVIDER_CONFIG = {
  cacheIdentifier: OUR_MODELS.cacheIdentifier,
  id: OUR_MODELS_GROUP_ID,
  type: OUR_MODELS.providerType,
} as const;

/**
 * What every signed-in ChatGPT account's config shares. Like our own, each is
 * synthesized in the main process rather than stored: its id and cache
 * identifier come from the account's registration, and its key is the
 * account's current OAuth access token.
 */
export const CHATGPT_ACCOUNT_PROVIDER_CONFIG = {
  displayName: "ChatGPT account",
  type: "chatgpt-account",
} as const;

/**
 * What every signed-in Grok account's config shares. Each is synthesized in
 * the main process: its id and cache identifier come from the account's
 * registration, and its key is the account's current OAuth access token.
 */
export const GROK_ACCOUNT_PROVIDER_CONFIG = {
  displayName: "Grok account",
  type: "grok-account",
} as const;

/**
 * The Claude account's config, synthesized in the main process for each
 * Claude subscription Instrument's own copy of Claude Code is signed in to.
 * Its `id` is the first account's; each one after it has an id of its own.
 * It carries no key: Claude Code holds the sign-in, and requests run through
 * it.
 */
export const CLAUDE_ACCOUNT_PROVIDER_CONFIG = {
  cacheIdentifier: "claude-account",
  displayName: "Claude account",
  id: "claude-account",
  type: "claude-account",
} as const;

/**
 * The width a page an agent opened lays out at. Most sites switch to their
 * tablet or phone layout below 1024px, which hides content the agent reads
 * the page by, so a side narrower than this shows such a page zoomed out to
 * its desktop layout.
 */
export const AGENT_PAGE_LAYOUT_WIDTH = 1024;

/**
 * The narrowest zoom an agent's page is at for the desktop width. Under it the
 * text is too small to read, and the page lays out narrower than desktop
 * instead.
 */
export const AGENT_PAGE_MIN_ZOOM = 0.75;
