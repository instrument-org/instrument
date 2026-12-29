import {
  DEFAULT_MODEL_SETTING,
  IMAGE_MODEL_SETTING,
  VIDEO_MODEL_SETTING,
} from "@/shared/actions";
import { DICTATION_LANGUAGES } from "@/shared/dictation";
import { FEATURE_METADATA, FeatureNameSchema } from "@/shared/features";
import { osConventionsFor } from "@/shared/os-conventions";
import { SEARCH_ENGINES, SearchEngineIdSchema } from "@/shared/search-engines";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ActionInput,
  modelWords,
} from "@instrument-org/workspace/electron";
import path from "node:path";
import { z } from "zod";

import type { preferences } from "./routes/preferences";

/**
 * The calls a window makes for the person that the action log keeps, by
 * route, each turned into what they did once the call succeeded: the file
 * actions taken in Files and the editors, the settings changed, and the
 * accounts the app runs on signed in to and out of. A file
 * opened, here or in another app, is the history's (`history-store.ts`). Only
 * these: every other call is the app reading, or something the person's
 * typing or scrolling drives. A route's input arrives as the window sent it,
 * so each is read through a schema of the fields it needs, and a call that
 * does not read is nothing.
 */

type Mapper = (input: unknown, output: unknown) => ActionInput[];

function mapper<I extends z.ZodType, O extends z.ZodType>(
  input: I,
  output: O,
  map: (input: z.output<I>, output: z.output<O>) => ActionInput[],
): Mapper {
  return (rawInput, rawOutput) => {
    const read = input.safeParse(rawInput);
    const answer = output.safeParse(rawOutput);
    return read.success && answer.success ? map(read.data, answer.data) : [];
  };
}

const OnePath = z.object({ path: z.string() });

/** What a copy or a move into a folder did, one action for each folder the things came from. */
function placing(kind: "copy" | "move"): Mapper {
  return mapper(
    z.object({ folder: z.string() }),
    z.object({ placed: z.array(z.object({ from: z.string() })) }),
    (input, output) => {
      const byFolder = new Map<string, string[]>();
      for (const { from } of output.placed) {
        const folder = path.dirname(from);
        byFolder.set(folder, [
          ...(byFolder.get(folder) ?? []),
          path.basename(from),
        ]);
      }
      return [...byFolder].map(([from, names]) => ({
        from,
        kind,
        names,
        to: input.folder,
      }));
    },
  );
}

/** A setting the person changed, by its label in Settings, and what it became in words. */
function setting<I extends z.ZodType>(
  name: string,
  input: I,
  value: (input: z.output<I>) => string,
): Mapper {
  return mapper(input, z.unknown(), (read) => [
    { kind: "setting", name, value: value(read) },
  ]);
}

/** An account signed in to or out of, by the provider's name, as a call's output says it went. */
function signIn(name: string): Mapper {
  return mapper(
    z.unknown(),
    z.object({ outcome: z.string() }),
    (_input, { outcome }) =>
      outcome === "signed-in" || outcome === "on-web"
        ? [{ did: "signed in", kind: "account", name }]
        : outcome === "failed"
          ? [{ did: "sign-in failed", kind: "account", name }]
          : [],
  );
}

function signOut(name: string): Mapper {
  return mapper(z.unknown(), z.unknown(), () => [
    { did: "signed out", kind: "account", name },
  ]);
}

const Enabled = z.object({ enabled: z.boolean() });
const onOff = (on: boolean) => (on ? "On" : "Off");

const THEMES: Record<string, string> = {
  dark: "Dark",
  light: "Light",
  system: "System",
};

const NOTIFICATION_MODES: Record<string, string> = {
  always: "Always",
  "needs-you": "Only when a chat needs you",
  never: "Never",
  unfocused: "Only when not focused",
};

const RELEASE_CHANNELS: Record<string, string> = {
  alpha: "Alpha",
  beta: "Beta",
  latest: "Stable",
};

/**
 * The preference setters the log does not keep: a toolbar's arrangement,
 * where a development build finds the API, and that the Open at login offer
 * was shown.
 */
type UnrecordedSetter =
  | "setAdBlockingPinned"
  | "setOpenAtLoginOffered"
  | "setPlatformApiServer";

/**
 * Every other preference setter, by its route. `ROUTES` has to name each,
 * so a new setter does not compile until it is recorded or listed above.
 */
type RecordedSetter = `preferences.${Exclude<
  Extract<keyof typeof preferences, `set${string}`>,
  UnrecordedSetter
>}`;

const ROUTES = {
  // A sign-in that went on to the website is signed in all the same.
  "auth.signInSocial": mapper(z.unknown(), z.string(), (_input, outcome) =>
    outcome === "signed-in" || outcome === "on-web"
      ? [{ did: "signed in", kind: "account", name: APP_NAME }]
      : [],
  ),
  "auth.signOut": signOut(APP_NAME),
  "chatgptAccount.signIn": signIn("ChatGPT"),
  "chatgptAccount.signOut": signOut("ChatGPT"),
  "claudeAccount.signOut": signOut("Claude"),
  "dictation.setLanguage": setting(
    "Dictation language",
    z.object({ language: z.string().optional() }),
    ({ language }) =>
      language === undefined
        ? "Detect"
        : (DICTATION_LANGUAGES.find((each) => each.code === language)?.name ??
          language),
  ),
  "dictation.setMicrophone": setting(
    "Dictation microphone",
    z.object({ microphone: z.object({ label: z.string() }).optional() }),
    ({ microphone }) => microphone?.label ?? "System default",
  ),
  "dictation.setSounds": setting(
    "Dictation sounds",
    z.object({ on: z.boolean() }),
    ({ on }) => onOff(on),
  ),
  "features.setEnabled": setting(
    "Experimental features",
    z.object({ enabled: z.boolean(), feature: FeatureNameSchema }),
    ({ enabled, feature }) =>
      `${FEATURE_METADATA[feature].title} ${onOff(enabled)}`,
  ),
  "files.copyInto": placing("copy"),
  // Named the way the file manager names a copy, beside the original.
  "files.duplicate": mapper(OnePath, OnePath, (input, output) => [
    {
      from: path.dirname(input.path),
      kind: "copy",
      names: [path.basename(input.path)],
      to: path.dirname(output.path),
    },
  ]),
  "files.moveInto": placing("move"),
  "files.newFolder": mapper(z.unknown(), OnePath, (_input, output) => [
    { kind: "new-folder", path: output.path },
  ]),
  "files.rename": mapper(OnePath, OnePath, (input, output) =>
    input.path === output.path
      ? []
      : [{ from: input.path, kind: "rename", to: output.path }],
  ),
  "files.trash": mapper(OnePath, z.unknown(), (input) => [
    { kind: "trash", paths: [input.path] },
  ]),
  // A save the file on disk turned away, since something else wrote it
  // first, wrote nothing.
  "files.write": mapper(OnePath, z.object({ ok: z.literal(true) }), (input) => [
    { kind: "edit", path: input.path },
  ]),
  "files.writeBytes": mapper(
    OnePath,
    z.object({ ok: z.literal(true) }),
    (input) => [{ kind: "edit", path: input.path }],
  ),
  "grokAccount.signIn": signIn("Grok"),
  "grokAccount.signOut": signOut("Grok"),
  "preferences.setAppIconBadge": setting(
    "Badge the app icon",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setAppIconBounce": setting(
    "Alert when a chat needs you",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setCountActiveUsers": setting(
    "Help count active users",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setDownloadUpdatesAutomatically": setting(
    "Download updates automatically",
    z.object({ on: z.boolean() }),
    ({ on }) => onOff(on),
  ),
  "preferences.setKeepRunning": setting(
    `Keep running in ${osConventionsFor(process.platform).trayPlace}`,
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setOpenAtLogin": setting(
    "Open at login",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  // Turned off, the log stops before the call is through, so only an On is
  // kept: the gap before it reads as the history being off.
  "preferences.setKeepHistory": setting(
    "Save history",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setAgentCompletionNotifications": setting(
    "Notify when tasks finish",
    z.object({ mode: z.string() }),
    ({ mode }) => NOTIFICATION_MODES[mode] ?? mode,
  ),
  "preferences.setBlockAds": setting("Block ads", Enabled, ({ enabled }) =>
    onOff(enabled),
  ),
  "preferences.setBlockAdsOnSite": setting(
    "Block ads",
    z.object({ enabled: z.boolean(), site: z.string() }),
    ({ enabled, site }) => `${onOff(enabled)} on ${site}`,
  ),
  // Sending from a new chat saves the model it sent with, so only a save
  // that changed it is kept.
  "preferences.setDefaultModelURI": mapper(
    z.object({ modelURI: z.string() }),
    z.object({ changed: z.literal(true) }),
    ({ modelURI }) => [
      {
        kind: "setting",
        name: DEFAULT_MODEL_SETTING,
        value: modelWords(modelURI),
      },
    ],
  ),
  // A pick of the model already set changes nothing, so isn't kept.
  "preferences.setImageModelURI": mapper(
    z.object({ modelURI: z.string() }),
    z.object({ changed: z.literal(true) }),
    ({ modelURI }) => [
      {
        kind: "setting",
        name: IMAGE_MODEL_SETTING,
        value: modelWords(modelURI),
      },
    ],
  ),
  "preferences.setVideoModelURI": mapper(
    z.object({ modelURI: z.string() }),
    z.object({ changed: z.literal(true) }),
    ({ modelURI }) => [
      {
        kind: "setting",
        name: VIDEO_MODEL_SETTING,
        value: modelWords(modelURI),
      },
    ],
  ),
  "preferences.setDeveloperMode": setting(
    "Developer mode",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setReleaseChannel": setting(
    "Release channel",
    z.object({ channel: z.string().optional() }),
    ({ channel }) =>
      channel === undefined
        ? "Default"
        : (RELEASE_CHANNELS[channel] ?? channel),
  ),
  "preferences.setRunProgramsWithoutSandbox": setting(
    "Run programs without a sandbox",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setShareActionsWithChats": setting(
    "Share recent activity with chats",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setShareRegionWithChats": setting(
    "Share your region with chats",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setShowBookmarksBar": setting(
    "Show bookmarks bar",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setSearchEngine": setting(
    "Search engine",
    z.object({ engine: SearchEngineIdSchema }),
    ({ engine }) => SEARCH_ENGINES[engine].name,
  ),
  "preferences.setSuggestSearches": setting(
    "Suggest searches",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setSuggestApps": setting(
    "Suggest apps",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setSuggestNextMessage": setting(
    "Suggest a next message",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "preferences.setTheme": setting(
    "Theme",
    z.object({ theme: z.string() }),
    ({ theme }) => THEMES[theme] ?? theme,
  ),
  "problems.setOfferFeedback": setting(
    "Ask for feedback",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  "problems.setSendAutomatically": setting(
    "Send error reports automatically",
    Enabled,
    ({ enabled }) => onOff(enabled),
  ),
  // A link type the person ticked "Always open" for, as Settings lists it.
  "utils.openAppLink": mapper(
    z.object({ answer: z.literal("always"), url: z.url() }),
    z.object({ opened: z.literal(true) }),
    ({ url }) => [
      {
        kind: "setting",
        name: "Open links without asking",
        value: `Always open ${new URL(url).protocol} links`,
      },
    ],
  ),
  "utils.forgetAlwaysOpenAppLinks": setting(
    "Open links without asking",
    z.object({ scheme: z.string().optional() }),
    ({ scheme }) =>
      scheme === undefined
        ? "Ask first for all links"
        : `Ask first for ${scheme} links`,
  ),
} satisfies Record<RecordedSetter, Mapper> & Record<string, Mapper>;

/** What a successful call to `route` says the person did: nothing for most calls, one action or a few for these. */
export function actionsOfCall(
  route: readonly string[],
  input: unknown,
  output: unknown,
): ActionInput[] {
  const routes: Record<string, Mapper> = ROUTES;
  return routes[route.join(".")]?.(input, output) ?? [];
}
