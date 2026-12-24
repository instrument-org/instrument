import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { opensTurn } from "./turns-of";

type Project = NonNullable<SessionMessageDataPart.ProjectDataPart["project"]>;

/** A project as a change names it, without its instructions. */
type NamedProject = Pick<Project, "emoji" | "id" | "name">;

/** One change to the standing instructions the agent reads, as a message brought it. */
export type InstructionsChange =
  /** The chat was filed under a project, or moved from one to another. */
  | { kind: "filed"; project: NamedProject }
  /** The chat was taken out of its project. */
  | { kind: "unfiled"; project: NamedProject }
  /** The project it stays under changed its instructions or folders. */
  | {
      foldersAdded: number;
      foldersRemoved: number;
      instructions?: "cleared" | "updated";
      kind: "project";
      project: NamedProject;
    }
  /** The workspace's own `AGENTS.md` changed. */
  | { instructions: "cleared" | "updated"; kind: "workspace" };

/** What a session was last told of its project and the workspace's instructions. */
interface Picture {
  /**
   * `null` for none. `unread`: its instructions have never been read for the
   * chat, so what they say is not known.
   */
  project?: (Project & { unread?: true }) | null;
  /** Empty for none. */
  workspace?: string;
}

/**
 * What changed in the project and workspace instructions with each message
 * that opens a turn, keyed by that message. `messages` is the whole session
 * from its start: a change is read against the picture before it, however
 * far back that is.
 *
 * Both parts are a whole picture on every message (`state` cadence), an empty
 * one left off until the session has had something in it (`goesUnsaid`). The
 * first message's picture is the baseline and says nothing, since the chat's
 * head names its project. After it, no picture yet means there was nothing.
 *
 * What the app writes after a message, before its turn (the notes of the
 * computer that runs it), and messages sent with it as one turn (`sentWith`)
 * count as that message's.
 *
 * Project instructions one of the session's own turns wrote are left out,
 * since that turn's reply says so: a change is the turn's where it is to the
 * text the turn's `data-setupChanges` part says it left. One the person made
 * after that is to another text, and is told.
 */
export function instructionsChanges(
  messages: readonly SessionMessage.WithParts[],
): Map<StoreId.Message, InstructionsChange[]> {
  const changes = new Map<StoreId.Message, InstructionsChange[]>();
  let opener: StoreId.Message | undefined;
  let before: Picture = {};
  let now: Picture = {};
  let movedComputer = false;
  const leftByTurns = messages.map(projectsLeftBy);
  let openerAt = 0;
  let previousOpenerAt = 0;
  const settle = () => {
    // The first record after the message before: a turn's comes at its end,
    // which can be after a message sent while it ran.
    const id = now.project?.id;
    const left =
      id === undefined
        ? undefined
        : leftByTurns
            .slice(previousOpenerAt)
            .find((projects) => projects?.[id] !== undefined)?.[id];
    const found = changesBetween(before, now, { left, movedComputer });
    if (opener !== undefined && found.length > 0) {
      changes.set(opener, found);
    }
  };

  for (const [at, message] of messages.entries()) {
    if (message.role !== "user") {
      continue;
    }
    if (
      opensTurn(message) &&
      (opener === undefined || message.metadata.sentWith !== opener)
    ) {
      settle();
      before =
        opener === undefined
          ? {}
          : { project: now.project ?? null, workspace: now.workspace ?? "" };
      now = before;
      movedComputer = false;
      opener = message.id;
      previousOpenerAt = openerAt;
      openerAt = at;
    }
    for (const part of message.parts) {
      if (part.type === "data-project") {
        now = { ...now, project: projectAsKnown(now.project, part.data) };
      } else if (
        part.type === "data-workspaceInstructions" &&
        // Still coming down from the cloud, which says nothing of a change.
        !part.data.notAtHand
      ) {
        now = { ...now, workspace: part.data.instructions ?? "" };
      } else if (
        part.type === "data-environmentChange" &&
        part.data.computer !== undefined
      ) {
        movedComputer = true;
      }
    }
  }
  settle();
  return changes;
}

/**
 * A fingerprint of a project's instructions, for a turn to record what it
 * left them as. Written by hand since the window reads this module too,
 * where Node's `crypto` is not there: FNV-1a, with the length.
 */
export function instructionsDigest(instructions: string | undefined): string {
  const text = instructions ?? "";
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** The instructions a turn that ended with this message left, a digest per project it changed. */
function projectsLeftBy(
  message: SessionMessage.WithParts,
): Record<string, string> | undefined {
  for (const part of message.parts) {
    if (part.type === "data-setupChanges") {
      return part.data.told?.projects;
    }
  }
  return undefined;
}

/**
 * The project a part names. One whose folder is not on the computer that
 * wrote the part, or whose instructions could not be read there just then,
 * keeps the instructions it was last known by.
 */
function projectAsKnown(
  known: Picture["project"],
  { project }: SessionMessageDataPart.ProjectDataPart,
): Picture["project"] {
  if (!project?.missing && !project?.instructionsNotRead) {
    return project;
  }
  if (!known || !isSameProject(known, project)) {
    return { ...project, unread: true };
  }
  const { instructions: _none, ...rest } = project;
  return {
    ...rest,
    ...(known.instructions && { instructions: known.instructions }),
    ...(known.unread && { unread: true }),
  };
}

interface ChangeContext {
  /** What one of the session's own turns left the project's instructions as (`instructionsDigest`). */
  left: string | undefined;
  /** A project's folders are each computer's own, so a move compares none. */
  movedComputer: boolean;
}

function changesBetween(
  before: Picture,
  now: Picture,
  context: ChangeContext,
): InstructionsChange[] {
  return [
    // The order the agent is told them in.
    ...(before.workspace === undefined || before.workspace === now.workspace
      ? []
      : [
          {
            instructions: now.workspace
              ? ("updated" as const)
              : ("cleared" as const),
            kind: "workspace" as const,
          },
        ]),
    ...(before.project === undefined || now.project === undefined
      ? []
      : projectChanges(before.project, now.project, context)),
  ];
}

function projectChanges(
  before: NonNullable<Picture["project"]> | null,
  after: NonNullable<Picture["project"]> | null,
  { left, movedComputer }: ChangeContext,
): InstructionsChange[] {
  if (after === null) {
    return before ? [{ kind: "unfiled", project: named(before) }] : [];
  }
  if (before === null || !isSameProject(before, after)) {
    return [{ kind: "filed", project: named(after) }];
  }
  const was = new Set(movedComputer ? [] : before.folders);
  const is = new Set(movedComputer ? [] : after.folders);
  const foldersAdded = [...is].filter((folder) => !was.has(folder)).length;
  const foldersRemoved = [...was].filter((folder) => !is.has(folder)).length;
  const instructionsChanged =
    !before.unread &&
    !after.unread &&
    (before.instructions ?? "") !== (after.instructions ?? "") &&
    left !== instructionsDigest(after.instructions);
  if (!instructionsChanged && foldersAdded === 0 && foldersRemoved === 0) {
    return [];
  }
  return [
    {
      foldersAdded,
      foldersRemoved,
      ...(instructionsChanged && {
        instructions: after.instructions ? "updated" : "cleared",
      }),
      kind: "project",
      project: named(after),
    },
  ];
}

function named({ emoji, id, name }: Project): NamedProject {
  return {
    ...(emoji !== undefined && { emoji }),
    ...(id !== undefined && { id }),
    name,
  };
}

/**
 * By id, which a rename keeps; by name for a part stored before the id was,
 * where a rename reads as a move.
 */
function isSameProject(before: Project, after: Project): boolean {
  return before.id !== undefined && after.id !== undefined
    ? before.id === after.id
    : before.name === after.name;
}
