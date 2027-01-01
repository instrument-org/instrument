import { IN_WORKSPACE_PREFIX } from "../../schemas/paths";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import {
  inWorkspacePath,
  isInWorkspacePath,
  workspaceHostPath,
} from "../workspace-relative-path";

/**
 * The paths a part names, as a log keeps them. A file or folder in the
 * workspace is kept by its place there (`workspace:/Chats/Plan/plan.md`),
 * which names the same file on every computer the workspace syncs to and on
 * one that only views it. One in the chat's own record folder, which each
 * computer keeps in its machine folder (a folder sent from a draft, copied
 * into `attachments/`), is kept by its path there
 * (`attachments/<message>/Plan`). One outside both keeps its own absolute
 * path, which means something only where it was written. Everything that
 * reads a chat through its fold sees this computer's host paths again.
 *
 * Only the paths the app itself put in a part change: the folders a chat
 * was granted, what was on screen or chosen when a message was sent, the
 * file a question was about, the files a task named. A file the person
 * attached already keeps its own form (`attachments.files`), and the
 * agent's words and tool calls are kept as it wrote them.
 */

type MapPath = (path: string) => string;

/**
 * The part with every path the app put in it kept by its place in the
 * chat's record folder (`chatDir`) or the workspace, where it is in one.
 */
export function portablePart(
  part: SessionMessagePart.Type,
  workspaceRoot: string,
  chatDir?: string,
): SessionMessagePart.Type {
  return withPaths(
    part,
    (path) =>
      (chatDir === undefined ? undefined : inChatDir(path, chatDir)) ??
      inWorkspacePath(path, workspaceRoot) ??
      path,
  );
}

/**
 * The part with every path kept by its place in the workspace, or in the
 * chat's record folder (`chatDir`), read as this computer's host path.
 */
export function localPart(
  part: SessionMessagePart.Type,
  workspaceRoot: string,
  chatDir?: string,
): SessionMessagePart.Type {
  return withPaths(part, (path) => {
    if (isInWorkspacePath(path)) {
      return workspaceHostPath(path, workspaceRoot) ?? path;
    }
    if (chatDir !== undefined && !ABSOLUTE.test(path)) {
      return (
        workspaceHostPath(`${IN_WORKSPACE_PREFIX}${path}`, chatDir) ?? path
      );
    }
    return path;
  });
}

/** A path as the system or a person spells one from the top: `/`, `\\`, `C:`, `~`. */
const ABSOLUTE = /^(?:[/\\~]|[a-z]:)/i;

/** A path in the chat's record folder by its place there, with forward slashes. */
function inChatDir(path: string, chatDir: string): string | undefined {
  return inWorkspacePath(path, chatDir)?.slice(IN_WORKSPACE_PREFIX.length);
}

/** The part with `map` applied to each of its paths; the part itself when no path changes. */
function withPaths(
  part: SessionMessagePart.Type,
  change: MapPath,
): SessionMessagePart.Type {
  let changed = false;
  const map: MapPath = (path) => {
    const mapped = change(path);
    changed ||= mapped !== path;
    return mapped;
  };
  const mapped = mapPaths(part, map);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- set inside the mapping callback
  return changed ? mapped : part;
}

function mapPaths(
  part: SessionMessagePart.Type,
  map: MapPath,
): SessionMessagePart.Type {
  const optional = (path: string | undefined) =>
    path === undefined ? undefined : map(path);
  switch (part.type) {
    case "data-asks":
      return {
        ...part,
        data: {
          ...part.data,
          asks: part.data.asks.map((ask) => ({
            ...ask,
            file: {
              ...ask.file,
              mount: optional(ask.file.mount),
              path: map(ask.file.path),
            },
          })),
        },
      };
    case "data-branchedFrom":
      return {
        ...part,
        data: {
          ...part.data,
          ...(part.data.folder !== undefined && {
            folder: map(part.data.folder),
          }),
          records: map(part.data.records),
          work: map(part.data.work),
        },
      };
    case "data-attachments":
      return part.data.folders === undefined
        ? part
        : {
            ...part,
            data: {
              ...part.data,
              folders: part.data.folders.map((folder) => ({
                ...folder,
                path: map(folder.path),
              })),
            },
          };
    case "data-folderChanges":
      return {
        ...part,
        data: {
          added: part.data.added.map((folder) => ({
            ...folder,
            path: map(folder.path),
          })),
          removed: part.data.removed.map((folder) => ({
            ...folder,
            path: map(folder.path),
          })),
        },
      };
    case "data-permissionAnswer":
      return part.data.kind === "folder"
        ? { ...part, data: { ...part.data, target: map(part.data.target) } }
        : part;
    case "data-taskEvent":
      return {
        ...part,
        data: {
          ...part.data,
          events: part.data.events.map((event) =>
            event.files === undefined
              ? event
              : { ...event, files: event.files.map(map) },
          ),
        },
      };
    case "data-setupChanges":
      return {
        ...part,
        data: {
          ...part.data,
          changes: part.data.changes.map((change) =>
            change.folders === undefined
              ? change
              : {
                  ...change,
                  folders: {
                    added: change.folders.added.map(map),
                    removed: change.folders.removed.map(map),
                  },
                },
          ),
        },
      };
    case "data-project": {
      const { project, was } = part.data;
      if (
        project?.folder === undefined &&
        project?.folders === undefined &&
        was?.folder === undefined
      ) {
        return part;
      }
      return {
        ...part,
        data: {
          ...part.data,
          project: project && {
            ...project,
            ...(project.folder === undefined
              ? {}
              : { folder: map(project.folder) }),
            ...(project.folders === undefined
              ? {}
              : { folders: project.folders.map(map) }),
          },
          ...(was?.folder === undefined
            ? {}
            : { was: { ...was, folder: map(was.folder) } }),
        },
      };
    }
    case "data-projectMentions":
      return {
        ...part,
        data: {
          ...part.data,
          projects: part.data.projects.map((project) =>
            project.folder === undefined
              ? project
              : { ...project, folder: map(project.folder) },
          ),
        },
      };
    case "data-projects":
      return part.data.projects === undefined
        ? part
        : {
            ...part,
            data: {
              ...part.data,
              projects: part.data.projects.map((project) =>
                project.folder === undefined
                  ? project
                  : { ...project, folder: map(project.folder) },
              ),
            },
          };
    case "data-viewContext": {
      const { attached, chosen, file, folder } = part.data;
      return {
        ...part,
        data: {
          ...part.data,
          attached: attached?.map((chip) =>
            chip.kind === "paths"
              ? {
                  ...chip,
                  items: chip.items.map((item) => ({
                    ...item,
                    path: map(item.path),
                  })),
                }
              : chip,
          ),
          chosen: chosen?.map((each) => ({
            ...each,
            mount: optional(each.mount),
            path: map(each.path),
          })),
          file: file && {
            ...file,
            mount: optional(file.mount),
            path: map(file.path),
          },
          folder: folder && { ...folder, mount: optional(folder.mount) },
        },
      };
    }
    case "data-actions":
    case "data-adminAskOpen":
    case "data-appEvent":
    case "data-backgroundProcesses":
    case "data-bookmarkChanges":
    case "data-browserStatus":
    case "data-chatChanges":
    case "data-chatContext":
    case "data-checklistTicks":
    case "data-closedCards":
    case "data-contextRollover":
    case "data-dateChange":
    case "data-diskSpace":
    case "data-environmentChange":
    case "data-fileChanges":
    case "data-fileVersions":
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
    case "data-questionAnswer":
    case "data-ratingCard":
    case "data-replyQuestion":
    case "data-requestFailure":
    case "data-requestNote":
    case "data-schedule":
    case "data-scheduledRun":
    case "data-settingChanges":
    case "data-setupNews":
    case "data-signedIn":
    case "data-skillMentions":
    case "data-startedFromChat":
    case "data-stepFacts":
    case "data-suggestions":
    case "data-summarizing":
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
    default:
      return part;
  }
}
