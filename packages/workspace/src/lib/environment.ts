import {
  describeImageParameters,
  describeVideoParameters,
} from "@instrument-org/ai-gateway";
import { type SessionHistory } from "./records/fold";
import os from "node:os";
import { pick, unique } from "radashi";

import {
  type Environment,
  type EnvironmentChange,
  EnvironmentSchema,
} from "../schemas/environment";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { APP_BUNDLE_ID } from "@instrument-org/shared";
import {
  imageOptionsText,
  localNetworkText,
  NO_IMAGE_MODEL_TEXT,
  NO_VIDEO_MODEL_TEXT,
  syncedFolderText,
  unreachableImageModelText,
  unreachableVideoModelText,
  videoOptionsText,
  windowsRegistryText,
} from "../model-text/context/environment-model-text";
import { ChatReads } from "./chat-reads";
import { filesFolderPath } from "./chat/output-folder";
import { listComputers } from "./computers";
import { getCurrentDate } from "./get-current-date";
import { getSystemInfo } from "./get-system-info";
import { readLocalNetworkAccess } from "./mac-local-network";
import { baselineRecorded, partsAfter } from "./last-told";
import { runningDevicesFolder } from "./local-records/held-copies";
import { mxcState } from "./native-sandbox/mxc";
import {
  NoMediaProvider,
  selectedModelWords,
  selectImageModel,
  selectVideoModel,
} from "./select-media-model";
import { workspaceHasPhone } from "./records/device-file";
import { sessionOfChat } from "./record-folders";
import {
  type Derived,
  indexedByRecords,
  kept,
  unkept,
} from "./workspace-index";
import { cloudFileChecksHere } from "./workspace-files";
import { shellPath } from "./workspace-fs-layout";
import { workspacePlaces } from "./workspace-places";
import { getWorkspaceSkillsDir } from "./workspace-skills-dir";
import { type AvailabilityServices } from "./capabilities/define";
import { type ModelAccess } from "./model-access/model-access";

/**
 * The computer this process runs on, as a session's model is told it.
 *
 * The output folder is the Files folder, worked out exactly as
 * `$INSTRUMENT_FILES` is (`filesFolderPath`), so what the model reads and
 * what its shell holds are the same folder.
 *
 * The image and video options are for the models Settings names, the ones
 * every chat makes images and videos with, so a change of either reaches a
 * running chat as a change of this. They come from each provider's list as
 * last read, since every message waits for this. Before a list has been read
 * at all, a chat keeps what it was `told` of the same model, so the first
 * read is no news to it.
 */
export async function currentEnvironment({
  models,
  services,
  told,
}: {
  models: ModelAccess;
  services: AvailabilityServices;
  told?: Environment;
}): Promise<Environment> {
  // Imported when asked: the shell's module reaches this one through the
  // commands that send a task a message.
  const { computerCommandsText } = await import("./create-bash-env");
  return {
    commands: computerCommandsText(services),
    computer: await getSystemInfo(),
    homeFolder: shellPath(os.homedir()),
    imageOptions: await imageOptions(models, told?.imageOptions),
    localNetwork: localNetworkText(await readLocalNetworkAccess(APP_BUNDLE_ID)),
    outputFolder: shellPath(filesFolderPath()),
    platform: process.platform,
    region: services.preferences.systemCountry?.() ?? "",
    syncedFolder: await syncedFolder(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    videoOptions: await videoOptions(models, told?.videoOptions),
    windowsRegistry: windowsRegistryText({
      isSandboxed: mxcState() === "works",
    }),
    workspaceSkillsFolder: shellPath(getWorkspaceSkillsDir()),
  };
}

/**
 * What syncs the workspace's folder and which other computers have it, told
 * only once another device's own file is here. A service is known by where the
 * folder is and what its app leaves on the disk, which can outlast the app;
 * another device using the folder shows that something does carry it.
 */
async function syncedFolder(): Promise<string> {
  const service = cloudFileChecksHere().cloudServiceOf(
    workspacePlaces().rootDir,
  );
  if (service === undefined) {
    return "";
  }
  const computers = (await listComputers())
    .filter(({ here }) => !here)
    .map(({ name }) => name);
  return computers.length > 0 ||
    (await workspaceHasPhone(runningDevicesFolder().devicesDir))
    ? syncedFolderText({ computers, service })
    : "";
}

/** What `generate_image` takes from the image model Settings names. */
async function imageOptions(
  models: ModelAccess,
  told: string | undefined,
): Promise<string> {
  const selected = await selectImageModel(models, {
    lastRead: true,
  });
  if (selected.isOk()) {
    const options = imageOptionsText({
      ...selectedModelWords(selected.value),
      parameters: describeImageParameters(selected.value.model),
    });
    return selected.value.isUnread && isSameModel(told, options)
      ? told
      : options;
  }
  return selected.error instanceof NoMediaProvider
    ? NO_IMAGE_MODEL_TEXT
    : unreachableImageModelText(selected.error.message);
}

/** Whether options a chat was told are for the model of these, which their first line names. */
function isSameModel(
  told: string | undefined,
  options: string,
): told is string {
  return told?.split("\n")[0] === options.split("\n")[0];
}

/** What `generate_video` takes from the video model Settings names. */
async function videoOptions(
  models: ModelAccess,
  told: string | undefined,
): Promise<string> {
  const selected = await selectVideoModel(models, {
    lastRead: true,
  });
  if (selected.isOk()) {
    const options = videoOptionsText({
      ...selectedModelWords(selected.value),
      parameters: describeVideoParameters(selected.value.model),
    });
    return selected.value.isUnread && isSameModel(told, options)
      ? told
      : options;
  }
  return selected.error instanceof NoMediaProvider
    ? NO_VIDEO_MODEL_TEXT
    : unreachableVideoModelText(selected.error.message);
}

/**
 * Every environment any session of the chat was told, in the shell's
 * spelling: each baseline's, and each as it stood after every note since. A
 * path a message kept is spelled as the computer that wrote it laid things
 * out, and a chat's own folder moves when its title settles, so these are
 * what a stored path is read against: the computer it came from, where that
 * computer kept the workspace, and every name the chat's folder was told
 * under. A note with no baseline before it is its facts alone. Empty for a
 * chat whose records cannot be read.
 *
 * A branch's copied conversation was told the folders of the chat it came
 * from, which are that chat's and not the branch's: what was told before a
 * branch's note is `copied`, with that chat's id, apart from what the branch
 * itself was told. A project's folder is the project's in either.
 */
export async function toldEnvironments(
  chatId: ChatId,
): Promise<ToldEnvironments> {
  const sessionId = sessionOfChat(chatId);
  return sessionId === undefined
    ? (await readToldEnvironments(chatId)).value
    : keptTold(chatId, sessionId, () => readToldEnvironments(chatId));
}

/** The places an environment names, which are all a path is read against. */
type ToldPlaces = Pick<
  EnvironmentChange,
  "computer" | "homeFolder" | "outputFolder" | "workspaceSkillsFolder"
>;

interface ToldEnvironments {
  copied?: { chat: string; told: ToldPlaces[] };
  /** Each folder a project was told in, by the project's id, whichever chat was told it. */
  projects: { folder: string; id: string }[];
  told: ToldPlaces[];
}

/**
 * What each chat was told, kept until its own session changes, and not when
 * a task of its is told: a task runs on the computer its chat was just told of.
 */
const keptTold = indexedByRecords<ToldEnvironments>("told_environments");

async function readToldEnvironments(
  chatId: ChatId,
): Promise<Derived<ToldEnvironments>> {
  const told: ToldPlaces[] = [];
  const projects: ToldEnvironments["projects"] = [];
  let copied: ToldEnvironments["copied"];
  let isWhole = true;
  const sessions = await ChatReads.sessions({
    chatId,
    includeChildSessions: true,
  });
  if (sessions.isErr()) {
    return unkept({ projects, told });
  }
  for (const session of sessions.value) {
    const history = await ChatReads.history({
      chatId,
      sessionId: session.id,
    });
    if (history.isErr()) {
      isWhole = false;
      continue;
    }
    let current: EnvironmentChange = {};
    let mine: ToldPlaces[] = [];
    for (const message of history.value.messages) {
      if (
        message.role === "session-context" &&
        message.metadata.environment !== undefined
      ) {
        current = message.metadata.environment;
        mine.push(placesOf(current));
      }
      for (const part of message.parts) {
        if (part.type === "data-branchedFrom") {
          copied = { chat: part.data.chat, told: mine };
          mine = [];
        }
        if (part.type === "data-environmentChange") {
          current = { ...current, ...part.data };
          mine.push(placesOf(current));
        }
        if (part.type === "data-project") {
          const { folder, id } = part.data.project ?? {};
          if (folder !== undefined && id !== undefined) {
            projects.push({ folder, id });
          }
        }
      }
    }
    told.push(...mine);
  }
  const read = {
    ...(copied && { copied }),
    projects: unique(projects, ({ folder, id }) => `${id}\0${folder}`),
    told,
  };
  return isWhole ? kept(read) : unkept(read);
}

function placesOf(environment: EnvironmentChange): ToldPlaces {
  return pick(environment, [
    "computer",
    "homeFolder",
    "outputFolder",
    "workspaceSkillsFolder",
  ]);
}

/** The facts whose absence says the same as an empty one. */
const EMPTY_WHEN_ABSENT = [
  "localNetwork",
  "region",
  "syncedFolder",
  "windowsRegistry",
] as const;

/** Each fact of `current` that differs from `told`, or undefined when none does. */
export function environmentChange(
  told: Environment,
  current: Environment,
): EnvironmentChange | undefined {
  const change: EnvironmentChange = {};
  for (const fact of EnvironmentSchema.keyof().exclude(EMPTY_WHEN_ABSENT)
    .options) {
    if (told[fact] !== current[fact]) {
      change[fact] = current[fact];
    }
  }
  // A session never told one of these was told nothing: that no access was
  // off, that no region was set, or that no sandbox closes the registry.
  for (const fact of EMPTY_WHEN_ABSENT) {
    const value = current[fact] ?? "";
    if ((told[fact] ?? "") !== value) {
      change[fact] = value;
    }
  }
  return Object.keys(change).length > 0 ? change : undefined;
}

/**
 * What the session's model was last told about its computer: what its
 * baseline recorded, with each environment note written since laid over it
 * in order. Read from the session's history, so it is what the model saw,
 * whichever computer the chat was last used on. Undefined for a session with
 * no baseline yet, or one from before baselines recorded it.
 */
export function lastToldEnvironment(
  history: SessionHistory,
): Environment | undefined {
  const recorded = baselineRecorded(history, "environment");
  if (recorded === undefined) {
    return undefined;
  }
  return partsAfter(
    history.messages,
    ["data-environmentChange"],
    recorded.writtenAt,
  ).reduce<Environment>(
    (told, note) => ({ ...told, ...note.data }),
    recorded.value,
  );
}

/**
 * The note for the message being sent when the computer differs from what the
 * session was last told, or undefined when it does not. Never rewrites the
 * baseline: the note supersedes it, so the request in front of it stays
 * byte-stable and cached.
 */
export async function detectEnvironmentChange({
  history,
  messageId,
  models,
  services,
  sessionId,
}: {
  /** The session's history the note is worked out from; see `newMessage`. */
  history: SessionHistory;
  messageId: StoreId.Message;
  models: ModelAccess;
  services: AvailabilityServices;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  const told = lastToldEnvironment(history);
  const change =
    told === undefined
      ? undefined
      : environmentChange(
          told,
          await currentEnvironment({ models, services, told }),
        );
  if (change === undefined) {
    return undefined;
  }
  return {
    data: change,
    metadata: {
      createdAt: getCurrentDate(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-environmentChange",
  };
}
