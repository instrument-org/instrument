import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import {
  browserStatusChangesModelNote,
  browserStatusModelNote,
} from "../model-text/notes/browser-status-model-text";
import { folderSkillsModelNote } from "../model-text/notes/folder-skills-model-text";
import { projectModelNote } from "../model-text/notes/project-model-text";
import { projectsModelNote } from "../model-text/notes/projects-model-text";
import { scheduleModelNote } from "../model-text/notes/schedule-model-text";
import { viewContextModelNote } from "../model-text/notes/view-context-model-text";
import { workspaceInstructionsModelNote } from "../model-text/notes/workspace-instructions-model-text";

type DataParts = SessionMessageDataPart.DataParts;

/** The parts whose cadence is `state`. */
type StateName = SessionMessageDataPart.NameWith<{ cadence: "state" }>;

type StateNote<K extends StateName> = {
  /** A picture with nothing in it, which is news only after one that had something. */
  isEmpty: (data: DataParts[K]) => boolean;
  note: (data: DataParts[K], options: StateNoteOptions) => string;
};

type StateNoteOptions = {
  /** The session the note is for, by its id, which reads itself as "you". */
  reader?: string;
  /**
   * How the agent's shell spells a host path; the host spelling when absent.
   * Passed in because this module is shared with the renderer, which has no
   * `process` and must not load the shell's filesystem layout.
   */
  shellPath?: (hostPath: string) => string;
};

/** A part declared `state` without an entry here does not compile. */
const STATE_NOTES: { [K in StateName]: StateNote<K> } = {
  browserStatus: {
    isEmpty: (data) => data.tabs.length === 0,
    note: (data, { reader }) => browserStatusModelNote(data, reader),
  },
  folderSkills: {
    isEmpty: (data) => data.skills.length === 0 && !data.more?.length,
    note: folderSkillsModelNote,
  },
  project: {
    isEmpty: (data) => data.project === null && data.was === undefined,
    note: ({ project }) => projectModelNote({ project }),
  },
  projects: {
    isEmpty: (data) => data.names.length === 0,
    note: projectsModelNote,
  },
  schedule: {
    isEmpty: (data) => data.schedule === null,
    note: scheduleModelNote,
  },
  viewContext: {
    isEmpty: () => false,
    note: (data, { shellPath }) => viewContextModelNote(data, shellPath),
  },
  workspaceInstructions: {
    isEmpty: (data) => !data.instructions && !data.notAtHand,
    note: workspaceInstructionsModelNote,
  },
};

/**
 * What a session's `state` parts tell the model, read oldest first. A writer
 * stores the whole picture on every message it can read it for, an empty one
 * included once the session has had something in it (`goesUnsaid`); this is
 * the one place that decides what of it is said: nothing when it reads as the
 * last note said, nothing for an empty picture before anything was said, and
 * for a picture told by its changes (the pages, an edited card), only what
 * changed since,
 * except a session's first note of it, which is whole even where the last
 * note said the same.
 * A project is compared by how it stands, so what it `was` is said once, with
 * the note that says it changed.
 * A message without the part says nothing, so a picture that could not be
 * read is never mistaken for an empty one.
 *
 * Request assembly and the transcript's developer cards read through the
 * same sequence, so a card shows exactly the note the model got.
 */
export function stateNotes(
  options: StateNoteOptions = {},
): (part: SessionMessagePart.DataPart) => string | undefined {
  const lastSaid = new Map<
    StateName,
    { part: SessionMessagePart.DataPart; text: string }
  >();
  return (part) => {
    const state = stateOf(part);
    if (state === undefined) {
      return undefined;
    }
    const last = lastSaid.get(state.name);
    if (last === undefined && state.isEmpty()) {
      return undefined;
    }
    const text = state.note({ ...options, reader: part.metadata.sessionId });
    // A picture told by its changes is said whole as a session's first note
    // of it, even as the last note said it: what its history said before
    // was told to another session (a task's chat), in pieces over its turns.
    const isNewReader =
      state.since !== undefined &&
      last !== undefined &&
      last.part.metadata.sessionId !== part.metadata.sessionId;
    if (last?.text === text && !isNewReader) {
      return undefined;
    }
    lastSaid.set(state.name, { part, text });
    if (state.asNews) {
      return state.asNews();
    }
    if (last === undefined || isNewReader || state.since === undefined) {
      return text;
    }
    const since = state.since(last.part, {
      ...options,
      reader: part.metadata.sessionId,
    });
    return since === "" ? undefined : since;
  };
}

/**
 * Whether a writer can leave `part` off its message: an empty picture in a
 * session whose history has never had anything in that picture. Every reader
 * reads a stretch of that history (a rollover's window, a task's inherited
 * start), where nothing was said of the picture before, so the part would say
 * nothing there, as a missing one does.
 */
export function goesUnsaid(
  part: SessionMessagePart.Type,
  history: readonly SessionMessage.WithParts[],
): boolean {
  if (stateOf(part)?.isEmpty() !== true) {
    return false;
  }
  return !history.some((message) =>
    message.parts.some(
      (earlier) =>
        earlier.type === part.type && stateOf(earlier)?.isEmpty() === false,
    ),
  );
}

/** A `state` part read through its `STATE_NOTES` entry; undefined for any other part. */
function stateOf(part: SessionMessagePart.Type):
  | {
      /** The note as it is said, where that has more to it than the picture it is compared by. */
      asNews?: () => string;
      isEmpty: () => boolean;
      name: StateName;
      note: (options: StateNoteOptions) => string;
      /** For a picture told by its changes, what changed since `before`, the part last said: empty where nothing is news. */
      since?: (
        before: SessionMessagePart.DataPart,
        options: StateNoteOptions,
      ) => string;
    }
  | undefined {
  const entry = <K extends StateName>(name: K, data: DataParts[K]) => ({
    isEmpty: () => STATE_NOTES[name].isEmpty(data),
    name,
    note: (options: StateNoteOptions) => STATE_NOTES[name].note(data, options),
  });
  switch (part.type) {
    case "data-browserStatus": {
      // The pages are told whole once, then as what changed.
      return {
        ...entry("browserStatus", part.data),
        since: (before) =>
          before.type === "data-browserStatus"
            ? browserStatusChangesModelNote(
                before.data,
                part.data,
                part.metadata.sessionId,
              )
            : browserStatusModelNote(part.data, part.metadata.sessionId),
      };
    }
    case "data-folderSkills": {
      return entry("folderSkills", part.data);
    }
    case "data-project": {
      return {
        ...entry("project", part.data),
        asNews: () => projectModelNote(part.data),
      };
    }
    case "data-projects": {
      return entry("projects", part.data);
    }
    case "data-schedule": {
      return entry("schedule", part.data);
    }
    case "data-viewContext": {
      // What was on screen is told whole each time it changes, but an edited
      // card only once, and again only once it reads differently.
      return {
        ...entry("viewContext", part.data),
        since: (before, { shellPath }) => {
          const told =
            before.type === "data-viewContext"
              ? (before.data.editedMessages ?? [])
              : [];
          const editedMessages = (part.data.editedMessages ?? []).filter(
            (edited) => !told.some((earlier) => isSameEdit(earlier, edited)),
          );
          return viewContextModelNote(
            { ...part.data, editedMessages },
            shellPath,
          );
        },
      };
    }
    case "data-workspaceInstructions": {
      return entry("workspaceInstructions", part.data);
    }
    default: {
      part.type satisfies Exclude<
        SessionMessagePart.Type["type"],
        `data-${StateName}`
      >;
      return undefined;
    }
  }
}

type EditedMessage = NonNullable<
  SessionMessageDataPart.ViewContextDataPart["editedMessages"]
>[number];

/** Whether two edited cards are the same card reading the same. */
function isSameEdit(a: EditedMessage, b: EditedMessage): boolean {
  return (
    a.card.partId === b.card.partId &&
    a.card.fence === b.card.fence &&
    a.kind === b.kind &&
    a.body === b.body &&
    a.subject === b.subject &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc
  );
}
