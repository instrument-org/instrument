import { type WorkspaceAppsConfig } from "../../types";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { appTitles, type TitledAppHere } from "../apps/titles";
import { isFromUser } from "../message-gap";
import { readActions } from "./read";
import { type Action } from "./schema";
import { mayShareActions } from "./sharing";
import { type PersonData } from "../person-data";
import { type PreferenceReads } from "../settings/preference-reads";

/** How far back the note reaches, at most: past it, what they did is another sitting. */
const NOTE_WINDOW_MS = 30 * 60_000;

/** How many rows the note has at most, the newest. */
const NOTE_ROWS_MAX = 8;

type Row = SessionMessageDataPart.ActionsDataPart["rows"][number];

/**
 * The kind a note row says for an action: its own, or for an app or a
 * permission, what was done with it; nothing for what a cap left out or a
 * screen of the app's own.
 */
function noteKindOf(action: Action): Row["kind"] | undefined {
  switch (action.kind) {
    case "app": {
      return APP_NOTE_KINDS[action.did];
    }
    case "permission": {
      // A rule every chat meets is a setting of Settings › Permissions.
      return action.id === undefined
        ? "setting"
        : `permission-${action.did === "allowed" ? "allowed" : "refused"}-${action.path === undefined ? "app" : "folder"}`;
    }
    case "change": {
      // A folder added to a project or removed from one changed the project.
      return action.thing === "folder" &&
        (action.did === "added" ||
          (action.did === "removed" && action.from !== undefined))
        ? "change-project"
        : CHANGE_NOTE_KINDS[action.thing];
    }
    // What the app changed on its own is not something the user did.
    case "account":
    case "setting": {
      return action.by === "app" ? undefined : action.kind;
    }
    // Which of the app's own screens was in front says nothing a message
    // leans on; it stays in the log and the command.
    case "capped":
    case "screen": {
      return undefined;
    }
    case "chat":
    case "copy":
    case "download":
    case "edit":
    case "error":
    case "file":
    case "folder":
    case "move":
    case "new-folder":
    case "open-with":
    case "page":
    case "put-back":
    case "rename":
    case "trash":
    case "update": {
      return action.kind;
    }
  }
}

const APP_NOTE_KINDS = {
  disconnected: "app-disconnected",
  removed: "app-removed",
  "sign-in failed": "app-sign-in-failed",
  "signed in": "app-signed-in",
} as const satisfies Record<
  Extract<Action, { kind: "app" }>["did"],
  Row["kind"]
>;

const CHANGE_NOTE_KINDS = {
  bookmark: "change-bookmarks",
  bookmarks: "change-bookmarks",
  "browsing data": "change-browsing-data",
  chat: "change-chat",
  extension: "change-extension",
  // An empty folder Undo took away again, or a skills folder loaded:
  // nothing a message leans on.
  folder: undefined,
  memory: "change-memory",
  project: "change-project",
  workspace: "change-workspace",
} as const satisfies Record<
  Extract<Action, { kind: "change" }>["thing"],
  Row["kind"] | undefined
>;

/** How many things one action did: the files of a move, copy or trash, else one. */
function countOf(action: Action): number {
  switch (action.kind) {
    case "copy":
    case "move": {
      return action.names.length;
    }
    case "trash":
    case "put-back": {
      return action.paths.length;
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "chat":
    case "download":
    case "edit":
    case "error":
    case "file":
    case "folder":
    case "new-folder":
    case "open-with":
    case "page":
    case "permission":
    case "rename":
    case "screen":
    case "setting":
    case "update": {
      return 1;
    }
  }
}

/** An app as the note names it: an account beside its service's others by its slug too. */
function appNamed(
  { name, slug }: Extract<Action, { kind: "app" }>,
  titles: ReadonlyMap<string, TitledAppHere> | undefined,
): string {
  const app = slug === undefined ? undefined : titles?.get(slug);
  if (app === undefined) {
    // One removed, while another account of its service is still here.
    return slug !== undefined &&
      [...(titles?.values() ?? [])].some((other) => other.name === name)
      ? `${name} (${slug})`
      : name;
  }
  if (!app.shared) {
    return name;
  }
  // The service's first account has the service's own slug.
  return app.slug === app.service
    ? `${name} (${app.slug})`
    : `another ${name} account (${app.slug})`;
}

/**
 * The note's rows from the actions before a message, oldest first: each
 * kind, how many in a row, the apps an app row was about, and the whole
 * minutes before `sentAt` of the newest of them, the newest `NOTE_ROWS_MAX`
 * rows. What a cap left out and
 * reading the very chat the message is in say nothing about what the
 * message means, and are left out.
 */
export function actionsNoteRows(
  actions: readonly Action[],
  {
    chatId,
    sentAt,
    titles,
  }: {
    chatId: ChatId;
    sentAt: Date;
    /** The apps here, by slug, for saying which account of a service one is. */
    titles?: ReadonlyMap<string, TitledAppHere>;
  },
): Row[] {
  const rows: Row[] = [];
  for (const action of actions) {
    const kind = noteKindOf(action);
    if (
      kind === undefined ||
      (action.kind === "chat" && action.id === chatId)
    ) {
      continue;
    }
    const minutes = Math.max(
      0,
      Math.floor((sentAt.getTime() - Date.parse(action.at)) / 60_000),
    );
    const app = action.kind === "app" ? appNamed(action, titles) : undefined;
    const last = rows.at(-1);
    if (last?.kind === kind) {
      last.count += countOf(action);
      last.minutes = minutes;
      if (app !== undefined && !last.apps?.includes(app)) {
        last.apps = [...(last.apps ?? []), app];
      }
      continue;
    }
    rows.push({
      ...(app === undefined ? {} : { apps: [app] }),
      count: countOf(action),
      kind,
      minutes,
    });
  }
  return rows.slice(-NOTE_ROWS_MAX);
}

/**
 * The kinds of things the user did in the app since the last message they
 * typed in the chat, at most `NOTE_WINDOW_MS` back, for the message they are
 * sending now; nothing when there were none or they keep it to themselves.
 * Read when the message is stored, since the note is rendered from what is
 * stored.
 */
export async function createActionsPart({
  apps,
  chatId,
  createdAt,
  history,
  messageId,
  personData,
  preferences,
  sessionId,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  chatId: ChatId;
  createdAt: Date;
  /** The session's messages the note is worked out from; see `newMessage`. */
  history: SessionMessage.WithParts[];
  messageId: StoreId.Message;
  personData: Pick<PersonData, "readPersonHistory">;
  preferences: Pick<PreferenceReads, "mayShareActions">;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  if (!mayShareActions(preferences)) {
    return undefined;
  }
  const previous = Math.max(
    ...history
      .filter(isFromUser)
      .map((message) => message.metadata.createdAt.getTime()),
  );
  const until = createdAt.getTime();
  const actions = await readActions({
    personData,
    since: Math.max(until - NOTE_WINDOW_MS, previous + 1),
    until,
  });
  const rows = actionsNoteRows(actions, {
    chatId,
    sentAt: createdAt,
    ...(actions.some((action) => action.kind === "app") && {
      titles: await appTitles(apps),
    }),
  });
  if (rows.length === 0) {
    return undefined;
  }
  return {
    data: { rows },
    metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
    type: "data-actions",
  };
}
