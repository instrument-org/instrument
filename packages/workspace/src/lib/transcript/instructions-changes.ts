import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { opensTurn } from "./opens-turn";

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
 * What one of the session's own turns did is left out, since that turn's
 * reply says so. It is read from what the turn recorded of its own writes
 * and commands (`madeByTurn`), never worked out here: instructions are the
 * turn's where they are the text it left, so one the person wrote after that
 * is told. `chatId` is whose moves between projects are the chat's own;
 * without it none is taken for the turn's.
 */
export function instructionsChanges(
  messages: readonly SessionMessage.WithParts[],
  chatId?: ChatId,
): Map<StoreId.Message, InstructionsChange[]> {
  const changes = new Map<StoreId.Message, InstructionsChange[]>();
  let opener: StoreId.Message | undefined;
  let before: Picture = {};
  let now: Picture = {};
  let movedComputer = false;
  const records = messages.map((message) => madeByTurn(message, chatId));
  const nextRecord = firstFromEach(records);
  let openerAt = 0;
  let previousOpenerAt = 0;
  const settle = () => {
    // The turns since the message before, which can be several (a task that
    // ended wakes the chat), and the next to end after this one: a turn's
    // record is on its last message, after any sent while it ran.
    const made = [
      ...records.slice(previousOpenerAt, openerAt),
      nextRecord[openerAt],
    ].filter((record) => record !== undefined);
    const found = changesBetween(before, now, { made, movedComputer });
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

/** What a turn recorded of its own changes to what this module compares. */
interface MadeByTurn {
  /** Each project's other folders it added or removed, by the project's id. */
  folders: Map<string | undefined, { added: string[]; removed: string[] }>;
  /** The project it filed the chat under, `null` for none. */
  filed?: string | null;
  /** What it left each project's instructions as (`instructionsDigest`), by id. */
  projects: Record<string, string>;
  /** What it left the workspace's own instructions as. */
  workspace?: string;
}

/** For each place in a list, the first value at it or after it. */
function firstFromEach<T>(values: readonly (T | undefined)[]) {
  let next: T | undefined;
  return values
    .toReversed()
    .map((value) => (next = value ?? next))
    .toReversed();
}

/** What a turn that ended with this message recorded of its own changes. */
function madeByTurn(
  message: SessionMessage.WithParts,
  chatId: ChatId | undefined,
): MadeByTurn | undefined {
  let made: MadeByTurn | undefined;
  for (const part of message.parts) {
    if (part.type === "data-setupChanges") {
      const { changes, told } = part.data;
      made = {
        ...made,
        folders: new Map(
          changes.flatMap(({ folders, id }) =>
            folders ? [[id, folders]] : [],
          ),
        ),
        projects: told?.projects ?? {},
        ...(told?.workspaceInstructions !== undefined && {
          workspace: told.workspaceInstructions,
        }),
      };
    } else if (part.type === "data-chatChanges" && part.data.by !== "person") {
      const move = part.data.changes.find(
        (change) => change.field === "project" && change.chat === chatId,
      );
      if (move?.field === "project") {
        made = { folders: new Map(), projects: {}, ...made, filed: move.after };
      }
    }
  }
  return made;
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
  /** What the session's own turns did, which is no news. */
  made: readonly MadeByTurn[];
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
    ...(before.workspace === undefined ||
    before.workspace === now.workspace ||
    context.made.some(
      ({ workspace }) => workspace === instructionsDigest(now.workspace),
    )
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
  { made, movedComputer }: ChangeContext,
): InstructionsChange[] {
  const isFiledByTurn = made.some(
    ({ filed }) => filed !== undefined && filed === (after?.id ?? null),
  );
  if (after === null) {
    return before && !isFiledByTurn
      ? [{ kind: "unfiled", project: named(before) }]
      : [];
  }
  if (before === null || !isSameProject(before, after)) {
    return isFiledByTurn ? [] : [{ kind: "filed", project: named(after) }];
  }
  const was = new Set(movedComputer ? [] : before.folders);
  const is = new Set(movedComputer ? [] : after.folders);
  const own = made.flatMap(({ folders }) => folders.get(after.id) ?? []);
  const foldersAdded = [...is].filter(
    (folder) =>
      !was.has(folder) && !own.some(({ added }) => added.includes(folder)),
  ).length;
  const foldersRemoved = [...was].filter(
    (folder) =>
      !is.has(folder) && !own.some(({ removed }) => removed.includes(folder)),
  ).length;
  const instructionsChanged =
    !before.unread &&
    !after.unread &&
    (before.instructions ?? "") !== (after.instructions ?? "") &&
    !made.some(
      ({ projects }) =>
        after.id !== undefined &&
        projects[after.id] === instructionsDigest(after.instructions),
    );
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
