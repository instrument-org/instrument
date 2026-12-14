import { APP_NAME } from "@instrument-org/shared";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { ACTIVITY_COMMAND } from "../commands/activity-command";
import { systemNote } from "./system-note";

type Row = SessionMessageDataPart.ActionsDataPart["rows"][number];

/** A count of things: `1 file`, `3 files`. */
function things(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Names in a list: `GitHub`, `GitHub and Linear`, `GitHub, Linear and Notion`. */
function listed(names: readonly string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** One phrase saying what kind of thing was done and how many, never to what, apart from the apps an app row names. */
function actionPhrase({ apps, count, kind }: Row) {
  const one = count === 1;
  const named = apps && apps.length > 0 ? listed(apps) : undefined;
  switch (kind) {
    case "folder": {
      return one
        ? "opened a folder in Files"
        : `opened ${things(count, "folder")} in Files`;
    }
    case "file": {
      return one ? "opened a file" : `opened ${things(count, "file")}`;
    }
    case "open-with": {
      return one
        ? "opened a file in another app"
        : `opened ${things(count, "file")} in another app`;
    }
    case "edit": {
      return one ? "edited a file" : `edited ${things(count, "file")}`;
    }
    case "move": {
      return `moved ${things(count, "file")}`;
    }
    case "copy": {
      return `copied ${things(count, "file")}`;
    }
    case "rename": {
      return one ? "renamed a file" : `renamed ${things(count, "file")}`;
    }
    case "trash": {
      return `moved ${things(count, "file")} to the Trash`;
    }
    case "new-folder": {
      return one ? "made a folder" : `made ${things(count, "folder")}`;
    }
    case "chat": {
      return one ? "read another chat" : `read ${count} other chats`;
    }
    case "page": {
      return one ? "visited a page" : `visited ${things(count, "page")}`;
    }
    case "download": {
      return one ? "downloaded a file" : `downloaded ${things(count, "file")}`;
    }
    case "app-signed-in": {
      if (named !== undefined) {
        return `signed in to ${named}`;
      }
      return one ? "signed in to an app" : `signed in to ${count} apps`;
    }
    case "app-disconnected": {
      if (named !== undefined) {
        return `disconnected ${named}`;
      }
      return one ? "disconnected an app" : `disconnected ${count} apps`;
    }
    case "app-sign-in-failed": {
      if (named !== undefined) {
        return `couldn't sign in to ${named}`;
      }
      return one
        ? "couldn't sign in to an app"
        : `couldn't sign in to ${count} apps`;
    }
    case "app-removed": {
      if (named !== undefined) {
        return `removed ${named}`;
      }
      return one ? "removed an app" : `removed ${count} apps`;
    }
    case "account": {
      return one ? "changed an account" : `changed ${things(count, "account")}`;
    }
    case "put-back": {
      return `put back ${things(count, "file")} from the Trash`;
    }
    case "change-chat": {
      return one ? "changed a chat" : `changed ${count} chats`;
    }
    case "change-project": {
      return one ? "changed a project" : `changed ${things(count, "project")}`;
    }
    case "change-memory": {
      return one ? "changed a memory" : `changed ${count} memories`;
    }
    case "change-extension": {
      return one
        ? "changed a browser extension"
        : `changed ${things(count, "browser extension")}`;
    }
    case "change-workspace": {
      return one
        ? "changed a workspace"
        : `changed ${things(count, "workspace")}`;
    }
    case "change-browsing-data": {
      return "cleared browsing data";
    }
    case "change-bookmarks": {
      return "undid an agent's bookmark changes";
    }
    case "update": {
      return one ? `updated ${APP_NAME}` : `updated ${APP_NAME} ${count} times`;
    }
    case "permission-allowed-folder": {
      return one
        ? "allowed a chat to use a folder"
        : `allowed chats to use ${things(count, "folder")}`;
    }
    case "permission-allowed-app": {
      return one
        ? "allowed a chat to use an app"
        : `allowed chats to use ${things(count, "app")}`;
    }
    case "permission-refused-folder": {
      return one
        ? "refused a chat a folder"
        : `refused chats ${things(count, "folder")}`;
    }
    case "permission-refused-app": {
      return one
        ? "refused a chat an app"
        : `refused chats ${things(count, "app")}`;
    }
    case "error": {
      return one ? "saw an error" : `saw ${things(count, "error")}`;
    }
    case "setting": {
      return one ? "changed a setting" : `changed ${things(count, "setting")}`;
    }
  }
}

/** The note's rows as the model reads them, without their dashes: `21m ago · opened a folder in Files`. */
function actionsNoteLines(
  data: SessionMessageDataPart.ActionsDataPart,
): string[] {
  return data.rows.map(
    (row) =>
      `${row.minutes < 1 ? "now" : `${row.minutes}m ago`} · ${actionPhrase(row)}`,
  );
}

/**
 * Tells the model what kinds of things the user did in the app before the
 * message, and where the names are: a note that named them pulled the agent
 * toward what the user had opened over what their words named.
 */
export function actionsModelNote(data: SessionMessageDataPart.ActionsDataPart) {
  const rows = actionsNoteLines(data)
    .map((line) => `- ${line}`)
    .join("\n");
  return systemNote`
    Background, not something they sent: what the user did in this app before this message, oldest first, naming only apps. \`${ACTIVITY_COMMAND.name}\` gives the names and paths, for when their words point at one of these.
    ${rows}
  `;
}
