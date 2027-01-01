import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

type ChatChange = SessionMessageDataPart.ChatChange;
type ProjectFieldChange = SessionMessageDataPart.ProjectFieldChange;

/** Words for a field put back, as the agent reads them. */
const PROJECT_FIELD_WORDS: Record<ProjectFieldChange["field"], string> = {
  about: "about line",
  color: "color",
  emoji: "mark",
  icon: "mark",
  name: "name",
  retired: "deletion",
};

const CHAT_FIELD_WORDS: Record<ChatChange["field"], string> = {
  archived: "archive",
  created: "start",
  project: "project",
  schedule: "schedule",
  starred: "star",
  title: "title",
  unread: "unread mark",
};

function listed(words: readonly string[]): string {
  const unique = [...new Set(words)];
  return unique.length < 2
    ? unique.join("")
    : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1) ?? ""}`;
}

function except(skipped: number): string {
  return skipped > 0 ? ", except what they had changed since" : "";
}

/**
 * Tells the agent the person took back a turn's `instrument projects`
 * changes with the card's Undo, so it does not set them again. Nothing for
 * a card not undone.
 */
export function undoneProjectsModelNote(
  data: SessionMessageDataPart.SetupChangesDataPart,
): string | undefined {
  if (!data.undone) {
    return undefined;
  }
  const said = data.changes.flatMap((change) => {
    if (change.kind !== "project") {
      return [];
    }
    if (change.change === "added" && change.project) {
      return [`${change.name} deleted`];
    }
    const fields = change.fields ?? [];
    const renamed = fields.find((field) => field.field === "name");
    const others = listed(
      fields
        .filter((field) => field.field !== "name")
        .map((field) => PROJECT_FIELD_WORDS[field.field]),
    );
    if (renamed) {
      return [
        `${renamed.after} is ${renamed.before} again${others ? `, its ${others} as before` : ""}`,
      ];
    }
    return others ? [`${change.name}'s ${others} as before`] : [];
  });
  if (said.length === 0) {
    return undefined;
  }
  return systemNote`
    The user clicked Undo on your earlier project changes: ${said.join("; ")}${except(data.undone.skipped)}. Do not redo them unless asked.
  `;
}

/**
 * Tells the agent the person took back a turn's `instrument chats` changes
 * with the card's Undo, so it does not make them again. Nothing for a card
 * not undone.
 */
export function undoneChatsModelNote(
  data: SessionMessageDataPart.ChatChangesDataPart,
): string | undefined {
  if (!data.undone) {
    return undefined;
  }
  const fields = new Map<string, string[]>();
  for (const change of data.changes) {
    fields.set(change.chat, [
      ...(fields.get(change.chat) ?? []),
      CHAT_FIELD_WORDS[change.field],
    ]);
  }
  const started = new Set<string>(
    data.changes
      .filter((change) => change.field === "created")
      .map((change) => change.chat),
  );
  // A chat the turn started is put away whole, whatever else it changed there.
  const said = [...fields].map(([chat, words]) =>
    started.has(chat)
      ? `chat ${chat}, which you started, is archived and runs nothing`
      : `chat ${chat}'s ${listed(words)} as before`,
  );
  return systemNote`
    The user clicked Undo on your earlier chat changes: ${said.join("; ")}${except(data.undone.skipped)}. Do not redo them unless asked.
  `;
}

/**
 * Tells the agent the person stopped this chat's schedule from the app, so
 * it does not count on the next run. Nothing once they put it back with
 * Undo, which leaves the schedule as it was.
 */
export function scheduleStoppedModelNote(
  data: SessionMessageDataPart.ChatChangesDataPart,
): string | undefined {
  const stopped = data.changes.find(
    (change) => change.field === "schedule" && change.after === null,
  );
  if (data.by !== "person" || data.undone || stopped?.field !== "schedule") {
    return undefined;
  }
  return systemNote`
    The user stopped this chat's schedule ("${stopped.before?.name ?? ""}") in the app; it runs no more unless set again.
  `;
}

/**
 * Tells the agent the person took back a turn's `instrument settings`
 * changes with the card's Undo, so it does not set them again. Nothing for a
 * card not undone.
 */
export function undoneSettingsModelNote(
  data: SessionMessageDataPart.SettingChangesDataPart,
): string | undefined {
  if (!data.undone) {
    return undefined;
  }
  const { left = [], skipped } = data.undone;
  const said = data.changes.flatMap(({ before, id, title }) =>
    left.includes(id) ? [] : [`${title} is ${before.label} again`],
  );
  const stayed = data.changes.flatMap(({ after, id, title }) =>
    left.includes(id) ? [`${title} stayed ${after.label}`] : [],
  );
  return systemNote`
    The user clicked Undo on your earlier settings changes: ${said.join("; ")}${except(skipped - left.length)}. ${stayed.length > 0 ? `Undo couldn't take back the rest: ${stayed.join("; ")}. ` : ""}Do not redo them unless asked.
  `;
}

/**
 * Tells the agent the person took back a turn's `instrument bookmarks`
 * changes with the card's Undo, so it does not make them again. Nothing for
 * a card not undone.
 */
export function undoneBookmarksModelNote(
  data: SessionMessageDataPart.BookmarkChangesDataPart,
): string | undefined {
  if (!data.undone) {
    return undefined;
  }
  const said = data.changes.flatMap(({ after, before }) => {
    const side = before ?? after;
    if (!side) {
      return [];
    }
    const name = `${side.kind === "folder" ? "the folder " : ""}"${side.title || (side.url ?? "")}"`;
    return [
      before === null
        ? `${name} removed`
        : after === null
          ? `${name} back`
          : `${name} as it was`,
    ];
  });
  return systemNote`
    The user clicked Undo on your earlier bookmark changes: ${said.join("; ")}${except(data.undone.skipped)}. Do not redo them unless asked.
  `;
}

/**
 * Tells the agent the person took back a turn's `instrument memory` changes
 * with the card's Undo, so it does not save them again. Nothing for a card
 * not undone.
 */
export function undoneMemoriesModelNote(
  data: SessionMessageDataPart.SetupChangesDataPart,
): string | undefined {
  if (!data.memoryUndone) {
    return undefined;
  }
  const said = data.changes.flatMap((change) =>
    change.kind === "memory" && change.memory
      ? [
          change.memory.before === null
            ? `${change.name} forgotten`
            : change.memory.after === null
              ? `${change.name} back`
              : `${change.name} as it was`,
        ]
      : [],
  );
  if (said.length === 0) {
    return undefined;
  }
  return systemNote`
    The user clicked Undo on your earlier memory changes: ${said.join("; ")}${except(data.memoryUndone.skipped)}. Do not save them again unless asked.
  `;
}

/**
 * Tells the agent the person put back an earlier version of a file from its
 * versions list, so it works from the file as it is now. Nothing for a
 * record no restore wrote.
 */
export function restoredFileModelNote(
  data: SessionMessageDataPart.FileVersionsDataPart,
  /** Spells a host path the way the agent's shell does. */
  shellPath: (hostPath: string) => string = (hostPath) => hostPath,
): string | undefined {
  const [file] = data.files;
  if (data.kind !== "restored" || file === undefined) {
    return undefined;
  }
  if (file.from !== undefined && file.number !== undefined) {
    return systemNote`
      The user restored ${shellPath(file.hostPath)} to v${String(file.from)}. That is the file now, v${String(file.number)}${file.copy === undefined ? "" : `, kept at ${shellPath(file.copy)}`}.
    `;
  }
  return systemNote`
    The user restored ${shellPath(file.hostPath)} to an earlier version${file.copy === undefined ? "" : `, the one kept at ${shellPath(file.copy)}`}. That is the file now.
  `;
}
