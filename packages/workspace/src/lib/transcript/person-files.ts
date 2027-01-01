import { nameOnDisk } from "@instrument-org/shared";
import {
  CHAT_FOLDER_NAMES,
  FILES_FOLDER_NAME,
  MEMORY_FOLDER_NAME,
} from "../../constants";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";

/**
 * What a chat's records say of which files are the person's: the ones they
 * attached, marked a place in or were handed by a reply, and the folders they
 * gave the chat. Every path is in one spelling (`comparable`). A row shows a
 * file only where this says it is theirs, so a script, a download or a note of
 * the agent's never shows, and neither does a file nothing here speaks for.
 */
export interface PersonFiles {
  /** Folders of the app's inside the person's: the workspace's skills and memories. */
  appFolders: string[];
  chatId: ChatId;
  /**
   * Files attached, marked or handed over; one in the work folder also by its
   * path from there. A copy in the chat's `attachments/` is known by where it is.
   */
  files: string[];
  /** The person's Files folder, the chat's project's folders and the folders granted to it. */
  folders: string[];
  /** The projects the chat has been filed under, by the names of their folders. */
  projects: string[];
}

/** The most files kept one by one, the oldest going first. */
const MOST_FILES = 200;

/** A home folder, as each system names one. */
const HOME = /^(?:\/[a-z])?\/(?:users|home)\/[^/]+(?=\/|$)/i;
/** The folders of a home folder that other apps keep things in, on macOS and Windows. */
const APPS_OWN = new Set(["appdata", "library"]);
/** The folders in macOS's Library that synced drives are in, which are the person's. */
const DRIVES = new Set(["cloudstorage", "mobile documents"]);
/** Where programs put what they will not keep, on macOS and Linux; Windows' is in AppData. */
const SCRATCH = /^\/(?:private\/)?(?:tmp|var\/folders|var\/tmp)(?:\/|$)/;
/** Folders in a project that hold what a tool can make again. */
const REMADE = new Set(["__pycache__", "node_modules"]);

/**
 * Reads {@link PersonFiles} off a session's messages, and again off the ones
 * that change. What was once said stays said: a file read while its folder
 * was open to the chat is the person's after the folder is taken back.
 */
export class PersonFilesReader {
  /** The same object until a message says something new. */
  current: PersonFiles;
  private readonly attached = new Set<string>();
  /** The Files folder, the person's wherever they keep it. */
  private readonly filesFolders = new Set<string>();
  private readonly given = new Set<string>();
  private readonly homes = new Set<string>();
  private readonly projects = new Set<string>();
  private readonly skills = new Set<string>();

  constructor(private readonly chatId: ChatId) {
    this.current = {
      appFolders: [],
      chatId,
      files: [],
      folders: [],
      projects: [],
    };
  }

  /** Whether the messages said anything new. */
  read(messages: readonly SessionMessage.WithParts[]): boolean {
    const before = this.size();
    for (const message of messages) {
      this.readMessage(message);
    }
    if (this.size() === before) {
      return false;
    }
    const folders = [
      ...this.filesFolders,
      ...[...this.given].filter((folder) => this.isTheirs(folder)),
    ];
    this.current = {
      // The memories are beside the skills.
      appFolders: [...this.skills].flatMap((folder) => [
        folder,
        comparable(`${folder}/../${MEMORY_FOLDER_NAME}`) ?? folder,
      ]),
      chatId: this.chatId,
      files: [...this.attached].slice(-MOST_FILES),
      folders: folders.filter(
        (folder) =>
          !folders.some((other) => other !== folder && isIn(folder, other)),
      ),
      projects: [...this.projects],
    };
    return true;
  }

  private size() {
    return (
      this.attached.size +
      this.filesFolders.size +
      this.given.size +
      this.homes.size +
      this.projects.size +
      this.skills.size
    );
  }

  private readMessage(message: SessionMessage.WithParts) {
    if (message.role === "session-context") {
      const { environment, folders } = message.metadata;
      add(this.homes, environment?.homeFolder);
      add(this.skills, environment?.workspaceSkillsFolder);
      this.readOutputFolder(environment?.outputFolder);
      add(this.given, ...(folders ?? []).map(({ path }) => path));
    }
    for (const part of message.parts) {
      switch (part.type) {
        case "data-asks": {
          add(
            this.attached,
            ...part.data.asks.flatMap(({ file }) => [
              file.path,
              inWorkFolder(comparable(file.path) ?? "", this.chatId),
            ]),
          );
          break;
        }
        case "data-attachments": {
          add(
            this.attached,
            ...part.data.files
              .flatMap(({ agentPath, filePath }) => [agentPath, filePath])
              .filter(
                (path) =>
                  path !== undefined &&
                  comparable(path)?.startsWith("/") &&
                  inAttachments(comparable(path) ?? "", this.chatId) ===
                    undefined,
              ),
          );
          add(this.given, ...(part.data.folders ?? []).map(({ path }) => path));
          break;
        }
        case "data-environmentChange": {
          add(this.homes, part.data.homeFolder);
          add(this.skills, part.data.workspaceSkillsFolder);
          this.readOutputFolder(part.data.outputFolder);
          break;
        }
        case "data-fileVersions": {
          // The other kinds are copies the app kept of a file no reply named.
          if (part.data.kind === undefined) {
            add(
              this.attached,
              ...part.data.files.flatMap(({ hostPath }) => [
                hostPath,
                inWorkFolder(comparable(hostPath) ?? "", this.chatId),
              ]),
            );
          }
          break;
        }
        case "data-folderChanges": {
          add(this.given, ...part.data.added.map(({ path }) => path));
          break;
        }
        case "data-permissionAnswer": {
          add(this.given, ...(part.data.folders ?? []).map(({ path }) => path));
          break;
        }
        case "data-project": {
          const { project, was } = part.data;
          for (const each of [project, was]) {
            if (each) {
              this.projects.add(each.name);
            }
          }
          add(this.given, project?.folder, ...(project?.folders ?? []));
          break;
        }
        case "data-viewContext": {
          for (const chip of part.data.attached ?? []) {
            for (const { kind, path } of chip.kind === "paths"
              ? chip.items
              : []) {
              add(kind === "file" ? this.attached : this.given, path);
            }
          }
          break;
        }
        case "data-actions":
        case "data-adminAskOpen":
        case "data-appEvent":
        case "data-backgroundProcesses":
        case "data-bookmarkChanges":
        case "data-branchedFrom":
        case "data-browserStatus":
        case "data-chatChanges":
        case "data-chatContext":
        case "data-checklistTicks":
        case "data-closedCards":
        case "data-contextRollover":
        case "data-dateChange":
        case "data-diskSpace":
        case "data-fileChanges":
        case "data-folderSkills":
        case "data-fromChat":
        case "data-groupLayout":
        case "data-guideStep":
        case "data-intent":
        case "data-jobEvent":
        case "data-layoutChanges":
        case "data-linkedTabs":
        case "data-listAnswer":
        case "data-maxSteps":
        case "data-memory":
        case "data-messageAction":
        case "data-messageGap":
        case "data-messageSend":
        case "data-modelAnswered":
        case "data-modelChange":
        case "data-movedFrom":
        case "data-openQuestions":
        case "data-openedByApp":
        case "data-outputLimit":
        case "data-pageTakeover":
        case "data-printAnswer":
        case "data-projectMentions":
        case "data-projects":
        case "data-questionAnswer":
        case "data-ratingCard":
        case "data-replyQuestion":
        case "data-requestFailure":
        case "data-requestNote":
        case "data-schedule":
        case "data-scheduledRun":
        case "data-settingChanges":
        case "data-setupChanges":
        case "data-setupNews":
        case "data-signedIn":
        case "data-skillMentions":
        case "data-startedFromChat":
        case "data-stepFacts":
        case "data-suggestions":
        case "data-summarizing":
        case "data-taskEvent":
        case "data-toolResultsCleared":
        case "data-turnEndLayout":
        case "data-unknown":
        case "data-videoEvent":
        case "data-workSummary":
        case "data-workspaceInstructions":
        case "file":
        case "reasoning":
        case "source-document":
        case "source-url":
        case "step-start":
        case "text":
        case "tool-ask_permission":
        case "tool-bash":
        case "tool-choose":
        case "tool-connect_app":
        case "tool-edit_file":
        case "tool-generate_image":
        case "tool-generate_video":
        case "tool-load_skill":
        case "tool-offer_feedback":
        case "tool-pick_files":
        case "tool-read_file":
        case "tool-send_to_user":
        case "tool-unavailable":
        case "tool-web_fetch":
        case "tool-web_search":
        case "tool-write_file":
        default: {
          break;
        }
      }
    }
  }

  /**
   * The person's Files folder, by its name: where an earlier build says
   * finished work goes is a folder of the chat's own, scripts included.
   */
  private readOutputFolder(folder: string | undefined) {
    if (folder && nameOnDisk(folder) === FILES_FOLDER_NAME) {
      add(this.filesFolders, folder);
    }
  }

  /**
   * Whether a folder given to the chat is one of the person's own: not their
   * whole home folder or one holding it, nor what the app or another one
   * keeps for itself, nor a place for scratch files.
   */
  private isTheirs(folder: string): boolean {
    const home =
      [...this.homes].find((each) => isIn(folder, each)) ??
      HOME.exec(folder)?.[0];
    const [top = "", next = ""] = folder
      .slice(home === undefined ? 0 : home.length + 1)
      .toLowerCase()
      .split("/");
    const homes = home === undefined ? this.homes : [...this.homes, home];
    return (
      folder.startsWith("/") &&
      folder.split("/").length > 2 &&
      ![...homes].some((each) => isIn(each, folder)) &&
      !folder.split("/").includes(".instrument") &&
      !SCRATCH.test(folder) &&
      (!APPS_OWN.has(top) || DRIVES.has(next))
    );
  }
}

/**
 * Whose a path is: for one of the person's files, a key every spelling of its
 * path shares, and undefined for any other.
 */
export type PersonFileOf = (path: string) => string | undefined;

const readings = new WeakMap<PersonFiles, PersonFileOf>();

export function personFileOf(
  personFiles: PersonFiles | undefined,
): PersonFileOf {
  if (!personFiles) {
    return () => undefined;
  }
  const known = readings.get(personFiles);
  if (known) {
    return known;
  }
  const { appFolders, chatId, folders } = personFiles;
  const files = new Set(personFiles.files);
  const isGiven = (at: string) =>
    !appFolders.some((folder) => isIn(at, folder)) &&
    folders.some(
      (folder) =>
        isIn(at, folder) &&
        !at
          .slice(folder.length + 1)
          .split("/")
          .some(isAside),
    );
  const answers = new Map<string, string | undefined>();
  const read = (path: string) => {
    if (answers.has(path)) {
      return answers.get(path);
    }
    const at = comparable(path);
    const answer =
      at === undefined
        ? undefined
        : (inAttachments(at, chatId) ??
          (files.has(at) || isGiven(at)
            ? (inWorkFolder(at, chatId) ?? at)
            : undefined));
    answers.set(path, answer);
    return answer;
  };
  readings.set(personFiles, read);
  return read;
}

/** The paths that are the person's files, each file once, as it was first written. */
export function onlyPersonFiles(
  paths: readonly string[],
  fileOf: PersonFileOf,
): string[] {
  const found = new Map<string, string>();
  for (const path of paths) {
    const file = fileOf(path);
    if (file !== undefined && !found.has(file)) {
      found.set(file, path);
    }
  }
  return [...found.values()];
}

/** A name in a folder of the person's that is no file of theirs: hidden, a program's lock, or made again by a tool. */
function isAside(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$") || REMADE.has(name);
}

/**
 * A `comparable` path in the chat's work folder, on whichever computer it is,
 * by its path from there, as the file tools name one back.
 */
function inWorkFolder(path: string, chatId: ChatId): string | undefined {
  const at = path.indexOf(`/${chatId}/`);
  return at !== -1 && /\/work\/[^/]+$/.test(path.slice(0, at))
    ? path.slice(at + chatId.length + 2)
    : undefined;
}

/**
 * A `comparable` path in the chat's `attachments/`, in whichever copy of its
 * records, by its path from the records' folder.
 */
function inAttachments(path: string, chatId: ChatId): string | undefined {
  const folder = `/chats/${chatId}/`;
  const at = path.indexOf(`${folder}${CHAT_FOLDER_NAMES.attachments}/`);
  return at === -1 ? undefined : path.slice(at + folder.length);
}

function add(to: Set<string>, ...paths: (string | undefined)[]) {
  for (const path of paths) {
    const at = path === undefined ? undefined : comparable(path);
    if (at !== undefined && at !== "/") {
      to.add(at);
    }
  }
}

function isIn(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/**
 * One spelling for the ways a path is written: the shell's slashes and drive
 * (`/c/Users`) for Windows' own, in lower case, since names there differ by
 * more than case; no `.` or `..`; and letters composed, as a person types
 * them where macOS keeps them apart. Undefined for one that climbs out of the
 * folder it starts in.
 */
function comparable(path: string): string | undefined {
  const slashed = path
    .normalize("NFC")
    .replaceAll("\\", "/")
    .replace(/^([A-Za-z]):(?=\/|$)/, "/$1");
  const isAbsolute = slashed.startsWith("/");
  const names: string[] = [];
  for (const name of slashed.split("/")) {
    if (name === "..") {
      if (names.pop() === undefined && !isAbsolute) {
        return undefined;
      }
    } else if (name !== "" && name !== ".") {
      names.push(name);
    }
  }
  const joined = `${isAbsolute ? "/" : ""}${names.join("/")}`;
  return /^\/[A-Za-z](?:\/|$)/.test(joined) ? joined.toLowerCase() : joined;
}
