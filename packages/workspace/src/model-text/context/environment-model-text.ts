import { countryName } from "../../lib/location-words";
import { APP_NAME } from "@instrument-org/shared";
import { FOLDER_VARIABLES } from "../../constants";
import type { LocalNetworkAccess } from "../../lib/mac-local-network";
import { MAC_APPS } from "../../lib/mac-apps/apps";
import { APP_COMMAND } from "../commands/app-command";
import {
  type Environment,
  type EnvironmentChange,
} from "../../schemas/environment";
import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
} from "../../schemas/cloud-service";
import { TOOL_NAMES } from "../../tools/name";
import { systemNote } from "../notes/system-note";

/**
 * A time zone by its region's name ("Central Time") rather than its IANA id
 * ("America/Chicago"): the id names a city the user may not live in, and a
 * model told it repeats the city as theirs. An id the runtime cannot name is
 * given as it is.
 */
export function timeZoneRegion(timeZone: string): string {
  try {
    return (
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        timeZoneName: "longGeneric",
      })
        .formatToParts(new Date())
        .find((part) => part.type === "timeZoneName")?.value ?? timeZone
    );
  } catch {
    return timeZone;
  }
}

/**
 * The country the computer's region setting names, for the system
 * information. Said as a setting, since a person abroad may never have
 * changed theirs.
 */
export function regionText(region: string): string {
  return `Region setting: ${countryName(region) ?? region}, the country the user set this computer to. Go by it for stores, prices, units and anything else that differs by country, unless they say otherwise; it may not be where they are right now.`;
}

/**
 * The link to Settings › Image model, where the person picks the model every
 * image is made with. The agent links it when that model can't make an image
 * or the person wants another.
 */
export const IMAGE_MODEL_SETTING_LINK =
  "[Image model](instrument://settings/image-model)";

/** The link to Settings › Video model, given as the image model's is. */
export const VIDEO_MODEL_SETTING_LINK =
  "[Video model](instrument://settings/video-model)";

/**
 * The link to the video model with nothing set, which opens Add a video
 * provider, as part of a sentence the agent writes.
 */
export const ADD_PROVIDER_LINK =
  "[add a provider](instrument://settings/video-model)";

/**
 * The image options the system information gives `generate_image`: which
 * model makes the images, on which connection, and the settings it takes
 * (`describeImageParameters`).
 */
export function imageOptionsText({
  connection,
  name,
  parameters,
}: {
  connection: string;
  name: string;
  parameters: string;
}): string {
  return `The image model is ${name} on ${connection}, which the user picks at ${IMAGE_MODEL_SETTING_LINK}.\n${parameters}`;
}

/** The image options while the model Settings names can't make images, and why. */
export function unreachableImageModelText(why: string): string {
  return `${why} The user picks the image model at ${IMAGE_MODEL_SETTING_LINK}.`;
}

/** The image options while nothing connected makes images. */
export const NO_IMAGE_MODEL_TEXT = `Nothing connected makes images, so no image model is set. The user adds one at ${IMAGE_MODEL_SETTING_LINK}.`;

/**
 * The video options the system information gives `generate_video`: which
 * model makes the videos, on which connection, and the settings it takes
 * (`describeVideoParameters`).
 */
export function videoOptionsText({
  connection,
  name,
  parameters,
}: {
  connection: string;
  name: string;
  parameters: string;
}): string {
  return `The video model is ${name} on ${connection}, which the user picks at ${VIDEO_MODEL_SETTING_LINK}.\n${parameters}`;
}

/** The video options while the model Settings names can't make videos, and why. */
export function unreachableVideoModelText(why: string): string {
  return `${why} The user picks the video model at ${VIDEO_MODEL_SETTING_LINK}.`;
}

/** The video options while nothing connected makes videos. */
export const NO_VIDEO_MODEL_TEXT =
  "Nothing connected makes videos yet. Call it all the same when the user wants one: that shows them a card to sign in from.";

/** The settings page where the person switches an app's Local Network access. */
const LOCAL_NETWORK_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";

/**
 * What the model is told about macOS's Local Network setting: a line while
 * the app is turned off there, since then nothing the chat runs reaches a
 * device on the user's network and the failure reads as an ordinary network
 * error. Empty for any other answer.
 */
export function localNetworkText(access: LocalNetworkAccess): string {
  return access === "denied"
    ? `Local Network access is off for ${APP_NAME} in macOS's Privacy & Security, so nothing you run reaches a device on the user's network (a private or \`.local\` address): \`${TOOL_NAMES.bash}\`, \`${TOOL_NAMES.webFetch}\` and the browser fail to connect. The user switches it on at [Local Network settings](${LOCAL_NETWORK_SETTINGS_URL}).`
    : "";
}

/**
 * What the model is told about writing Windows' registry where its programs
 * run in MXC's container, whose low integrity refuses a write even under the
 * person's own `HKCU` with an error that reads as Windows' own. Empty where
 * they run in none, and can write it.
 */
export function windowsRegistryText({
  isSandboxed,
}: {
  isSandboxed: boolean;
}): string {
  return isSandboxed
    ? `${APP_NAME}'s sandbox keeps programs you run from writing the registry, \`HKCU\` included, so a setting stored there (dark mode, the taskbar, wallpaper) can't be changed from a command.`
    : "";
}

/**
 * What the model is told of the cloud service syncing the workspace's
 * folder, since nothing on the disk says a file there is older than the one
 * another device wrote. That each file comes on its own is said because a
 * model told only of the syncing takes a missing file for one never made.
 */
export function syncedFolderText({
  computers,
  service,
}: {
  /** The names of the person's other computers that have the folder. */
  computers: readonly string[];
  service: CloudService;
}): string {
  const name =
    service === "other" ? "A cloud service" : CLOUD_SERVICE_NAMES[service];
  const named = computers.length === 0 ? "" : ` (${computers.join(", ")})`;
  return `${name} syncs the user's ${APP_NAME} folder with their other devices${named}. Each file arrives on its own, sometimes hours late: one here may be an older version, and one missing may be only on another device.`;
}

/** The folders the system prompt names by variable, and what each is called. */
const VARIABLE_FOLDERS = [
  ["outputFolder", "Their Files folder", FOLDER_VARIABLES.files],
  [
    "workspaceSkillsFolder",
    "The workspace's skills folder",
    FOLDER_VARIABLES.workspaceSkills,
  ],
] as const satisfies [keyof Environment, string, string][];

/**
 * A link in a reply that opens a page of the system's settings, which Studio
 * opens for this platform's scheme (`openExternal`) and draws apart from a
 * web link. The agent links one wherever the user changes a setting
 * themselves, and after a no to a change only an administrator can make,
 * which otherwise goes through a bash call with `admin` that the user allows
 * on a card and in the system's own prompt. `shell` is what runs an admin
 * command here, and `example` a settings link, written the way the reply
 * writes it.
 */
function settingsGuidance(shell: string, example: string, app: string): string {
  return `The \`${app}\` app, once connected (\`${APP_COMMAND.name} catalog ${app}\`), changes the common settings (dark mode, wallpaper, volume, the screen's resolution, the default printer) with an Undo for the user. A Markdown link in your reply can open a page of the system's settings: ${example}. Whenever the user would change a setting themselves (a permission, notifications, an input level), link its page. A setting only an administrator changes (the time zone, sharing, the firewall) goes through a bash call with \`admin: true\`, which runs in ${shell}: never sudo, and never ask for the user's password. If they don't allow it, link its page.`;
}

/**
 * A link in a reply to another app by its own address, which Studio draws as
 * a chip with that app's icon and opens on a click, where an app on the
 * computer opens it. Told on the platforms that can name that app.
 */
const OTHER_APP_LINKS =
  "A link to another app's own address opens that app: `[Daily note](obsidian://open?vault=Notes&file=Daily)`, `[the standup channel](slack://channel?team=T123&id=C456)`.";

/**
 * What working on this platform asks of the agent, beyond what every
 * computer does: the Mac's own apps as apps to set up, Windows paths, and
 * where in the system's settings a change only the user can make is made.
 * Told in the system information, and again when a chat moves to a computer
 * on another platform, never in the system prompt, which reads the same on
 * every computer. `windowsRegistry` is the environment's, said on Windows.
 */
export function platformGuidance({
  platform,
  windowsRegistry,
}: Pick<EnvironmentChange, "platform" | "windowsRegistry">):
  | string
  | undefined {
  switch (platform) {
    case "darwin": {
      return [
        `The Mac's own apps are apps like any other, set up from \`${APP_COMMAND.name} catalog\`: ${MAC_APPS.map((app) => `\`${app.server}\``).join(", ")}.`,
        `To find a file by its contents, kind or date rather than by name, ask Spotlight: \`mdfind -onlyin ~ 'boarding pass'\`, or \`mdfind -onlyin ~ 'kMDItemContentType == com.adobe.pdf && kMDItemContentCreationDate > $time.today(-7)'\`. A folder this chat can't open is left out with no error, so before saying a file isn't there, ask for the folder it would be in.`,
        settingsGuidance(
          "the Mac's own bash, not your shell",
          "[Open Sound settings](x-apple.systempreferences:com.apple.Sound-Settings.extension), a Privacy & Security pane by its anchor, `x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone`, and any other pane by the `CFBundleIdentifier` of its `.appex` in `/System/Library/ExtensionKit/Extensions/`",
          "system-settings",
        ),
        OTHER_APP_LINKS,
      ].join(" ");
    }
    case "win32": {
      return [
        "The shell spells a Windows path the POSIX way (`C:\\Users\\sam` is `/c/Users/sam`); when you name a path to the user, write it the Windows way. Paths you pass a program as arguments are converted, but paths written inside a script's own code are not: write those the Windows way. `/tmp` in the shell is the temp folder (`%TEMP%`); a script gets it from its language (`tempfile.gettempdir()`, `os.tmpdir()`, `$env:TEMP`) rather than writing `/tmp`. `tasklist` lists every process on the computer; a program you start (PowerShell's `Get-Process` included) may see only its own.",
        ...(windowsRegistry ? [windowsRegistry] : []),
        settingsGuidance(
          "Windows PowerShell",
          "[Open Sound settings](ms-settings:sound)",
          "windows-settings",
        ),
        OTHER_APP_LINKS,
      ].join(" ");
    }
    case undefined:
    default: {
      return undefined;
    }
  }
}

/**
 * What runs a shell script saved in the user's folders: the computer's own
 * shell and tools (`shell-commands/script-shell.ts`), but on Windows, where
 * the agent's shell runs every script. Told beside what the agent's own shell
 * is, and again when a chat moves to a computer on another platform.
 */
export function savedScriptText(
  platform: EnvironmentChange["platform"],
): string | undefined {
  switch (platform) {
    case "darwin": {
      return "A shell script saved in the user's folders (a project, say, but not a skill) runs in the Mac's own shell and tools, not yours: usually Apple's bash 3.2 with BSD `stat`, `date` and `sed`. Write it for those (`stat -f %m`, `date -v-30d`, `date -jf %F`, `sed -i ''`), without `declare -A`, `mapfile` or `${x,,}`: a script that uses what they lack prints an error and carries on.";
    }
    case "linux": {
      return "A shell script saved in the user's folders (a project, say, but not a skill) runs in the computer's own shell and tools, not yours; they are usually GNU too.";
    }
    case "win32": {
      return "Your shell runs every shell script, one saved in the user's folders too.";
    }
    case undefined:
    default: {
      return undefined;
    }
  }
}

/**
 * Where the folders the system prompt names by variable are on this computer,
 * for the system information. A tool that takes a path reads no variable, so
 * the agent needs them written out too.
 */
export function folderVariablesText(environment: Environment): string {
  const folders = VARIABLE_FOLDERS.map(
    // Quoted, since a conversation's folder is named for it and can hold
    // spaces and commas that would otherwise run into the next one.
    ([fact, , variable]) => `\`$${variable}\` is \`${environment[fact]}\``,
  ).join(", ");
  return `On this computer ${folders}. Write a path out in full where a tool takes one, since only the shell reads a variable.`;
}

/**
 * What the session's system information says about the commands only this
 * computer's shell has and the image and video options, beside the computer itself.
 */
export function computerToolsText(environment: Environment): string {
  return [
    environment.commands,
    environment.localNetwork,
    environment.imageOptions !== undefined &&
      `For \`${TOOL_NAMES.generateImage}\`: ${environment.imageOptions}`,
    environment.videoOptions !== undefined &&
      `For \`${TOOL_NAMES.generateVideo}\`: ${environment.videoOptions}`,
  ]
    .filter((line) => typeof line === "string" && line !== "")
    .join("\n");
}

/**
 * Tells the model which facts about its computer changed since the session's
 * system information was written: the chat moved to another computer, the OS
 * updated, the time zone or a folder moved.
 *
 * The system information is never rewritten, so this supersedes it rather
 * than replacing it, and everything cached behind it stays cached.
 */
export function environmentChangeModelNote(
  change: EnvironmentChange,
): null | string {
  const facts = [
    change.computer && `- The computer: ${change.computer}`,
    change.timeZone && `- Time zone: ${timeZoneRegion(change.timeZone)}`,
    change.region !== undefined &&
      (change.region === ""
        ? "- Region setting: not shared. Go by what the user says and the time zone."
        : `- ${regionText(change.region)}`),
    change.homeFolder && `- The user's home folder: \`${change.homeFolder}\``,
    ...VARIABLE_FOLDERS.map(
      ([fact, name, variable]) =>
        change[fact] && `- ${name} (\`$${variable}\`): \`${change[fact]}\``,
    ),
    change.commands !== undefined &&
      (change.commands === ""
        ? "- Your shell has only the commands the bash tool lists."
        : `- Commands beyond the bash tool's list:\n${change.commands}`),
    change.imageOptions !== undefined &&
      `- For \`${TOOL_NAMES.generateImage}\`: ${change.imageOptions}`,
    change.videoOptions !== undefined &&
      `- For \`${TOOL_NAMES.generateVideo}\`: ${change.videoOptions}`,
    change.localNetwork !== undefined &&
      (change.localNetwork === ""
        ? "- Local Network access is no longer off: devices on the user's network can be reached."
        : `- ${change.localNetwork}`),
    change.syncedFolder !== undefined &&
      (change.syncedFolder === ""
        ? `- No other device of the user's is known to share their ${APP_NAME} folder now.`
        : `- ${change.syncedFolder}`),
    // With a new platform, that platform's guidance says it.
    change.platform === undefined &&
      change.windowsRegistry !== undefined &&
      (change.windowsRegistry === ""
        ? `- ${APP_NAME}'s sandbox no longer keeps programs you run from writing the registry.`
        : `- ${change.windowsRegistry}`),
  ].filter((fact) => typeof fact === "string");
  if (facts.length === 0) {
    return null;
  }

  const lines = [
    "These facts about the computer changed since the system information above was written, which they supersede:",
    ...facts,
  ];
  if (change.computer !== undefined || change.homeFolder !== undefined) {
    lines.push(
      "Paths named earlier in this conversation may belong to the computer it ran on before; check one before you rely on it.",
    );
  } else if (VARIABLE_FOLDERS.some(([fact]) => change[fact] !== undefined)) {
    // A file named earlier keeps the path it had when it was named, so after
    // the workspace moves an upload or a workspace file is under the new
    // folders rather than at that path.
    lines.push(
      "Paths named earlier in this conversation, such as the files the user sent, may point where these folders were before; look under the new ones instead.",
    );
  }
  for (const text of [
    platformGuidance(change),
    savedScriptText(change.platform),
  ]) {
    if (text !== undefined) {
      lines.push(text);
    }
  }

  return systemNote`
    ${lines.join("\n")}
  `;
}
