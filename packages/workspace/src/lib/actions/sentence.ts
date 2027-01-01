import { APP_NAME, pageAddress } from "@instrument-org/shared";

import { FOLDER_VARIABLES } from "../../constants";
import { shellPath as shellSpelling } from "../shell-path";
import { type Action, type ActionInput } from "./schema";

/**
 * One action as a plain sentence about the person, without its subject or
 * its time: "moved a.pdf, b.pdf from /Users/sam/Downloads into
 * /Users/sam/Documents". Every path is written out in full as the agent's
 * shell spells it, and another chat is named by its records folder, so the
 * agent can open what a sentence names.
 */
export function actionSentence(
  action: Action | ActionInput,
  shellPath: (hostPath: string) => string = shellSpelling,
): string {
  switch (action.kind) {
    case "folder": {
      const selected = action.selected?.length
        ? `, with ${action.selected.join(", ")} selected`
        : "";
      return `opened the folder ${shellPath(action.path)} in Files${selected}`;
    }
    case "file": {
      return `opened ${shellPath(action.path)}`;
    }
    case "open-with": {
      return `opened ${shellPath(action.path)} in ${action.app ?? "another app"}`;
    }
    case "edit": {
      return `edited and saved ${shellPath(action.path)}`;
    }
    case "move":
    case "copy": {
      return `${action.kind === "move" ? "moved" : "copied"} ${action.names.join(", ")} from ${shellPath(action.from)} into ${shellPath(action.to)}`;
    }
    case "rename": {
      return `renamed ${shellPath(action.from)} to ${shellPath(action.to)}`;
    }
    case "trash": {
      return `moved ${action.paths.map((each) => shellPath(each)).join(", ")} to the Trash`;
    }
    case "new-folder": {
      return `made the folder ${shellPath(action.path)}`;
    }
    case "chat": {
      return `read the chat "${action.title}", its records in $${FOLDER_VARIABLES.chats}/${action.id}`;
    }
    case "page": {
      return action.title
        ? `visited "${action.title}" at ${pageAddress(action.url)}`
        : `visited ${pageAddress(action.url)}`;
    }
    case "download": {
      return `downloaded ${shellPath(action.path)}${action.url ? ` from ${action.url}` : ""}`;
    }
    case "app": {
      return `${APP_DID[action.did]} the app "${action.name}"${action.slug === undefined ? "" : ` (${action.slug})`}`;
    }
    case "account": {
      return `${byApp(action)}${ACCOUNT_DID[action.did]} the ${action.name} account`;
    }
    case "put-back": {
      return `put back ${action.paths.map((each) => shellPath(each)).join(", ")} from the Trash`;
    }
    case "change": {
      return changeSentence(action, shellPath);
    }
    case "update": {
      return `updated ${APP_NAME} from ${action.from} to ${action.to}`;
    }
    case "permission": {
      const what =
        action.path === undefined ? (action.app ?? "") : shellPath(action.path);
      if (action.id !== undefined) {
        const chat = `the chat "${action.title ?? "a chat"}"`;
        return action.did === "allowed"
          ? `allowed ${chat} to use ${what}`
          : `refused ${chat} ${what}`;
      }
      switch (action.did) {
        case "reset": {
          return "reset every permission in Settings › Permissions, taking back what every chat was allowed and refused";
        }
        case "removed": {
          return `removed the rule for ${what} in Settings › Permissions`;
        }
        case "allowed":
        case "ask first":
        case "refused": {
          return `set ${what} to "${RULE_WORDS[action.did]}" for every chat in Settings › Permissions`;
        }
      }
    }
    case "error": {
      return `saw the error "${action.message}"${action.where ? ` (${action.where})` : ""}`;
    }
    case "screen": {
      return `opened ${action.name}`;
    }
    case "setting": {
      return `${byApp(action)}changed the setting "${action.name}" to "${action.value}"`;
    }
    case "capped": {
      return action.of === "day"
        ? "(the log stopped here for the rest of the day, past its daily limit)"
        : `(${action.dropped} more ${action.of} actions were left out here, past the log's limit)`;
    }
  }
}

/** What a change the app made on its own says before it, since the sentence's subject is the person. */
function byApp(action: { by?: "app" }): string {
  return action.by === "app" ? `(${APP_NAME} itself, not the user) ` : "";
}

const APP_DID = {
  disconnected: "disconnected",
  removed: "removed",
  "sign-in failed": "couldn't sign in to",
  "signed in": "signed in to",
} as const satisfies Record<
  Extract<ActionInput, { kind: "app" }>["did"],
  string
>;

const ACCOUNT_DID = {
  added: "added an API key for",
  removed: "removed",
  "sign-in failed": "couldn't sign in to",
  "signed in": "signed in to",
  "signed out": "signed out of",
  "turned off": "turned off",
  "turned on": "turned on",
} as const satisfies Record<
  Extract<ActionInput, { kind: "account" }>["did"],
  string
>;

/** A rule's level as Settings › Permissions words it. */
const RULE_WORDS = {
  allowed: "Allowed",
  "ask first": "Ask first",
  refused: "Not allowed",
} as const;

type Change = Extract<Action | ActionInput, { kind: "change" }>;

/** A change to one of the app's own things: `archived the chat "Trip"`. */
function changeSentence(
  action: Change,
  shellPath: (hostPath: string) => string,
): string {
  if (action.thing === "folder") {
    const folder = `the folder ${shellPath(action.name)}`;
    switch (action.did) {
      case "loaded": {
        return `let ${APP_NAME} load the skills in ${folder}`;
      }
      case "added": {
        return `added ${folder} to the project "${action.to}"`;
      }
      case "removed": {
        return action.from === undefined
          ? `removed the empty folder ${shellPath(action.name)}`
          : `removed ${folder} from the project "${action.from}"`;
      }
    }
  }
  const what =
    action.thing === "browsing data"
      ? `the browser's ${action.name.toLowerCase()}`
      : action.thing === "bookmarks"
        ? action.name
        : `the ${action.thing} "${action.name}"`;
  // Each verb is listed, and each thing where the verb reads differently by
  // it, so a new one does not compile until it is worded here.
  switch (action.did) {
    case "trashed": {
      return `deleted ${what}`;
    }
    case "moved": {
      switch (action.thing) {
        case "chat": {
          return action.to === undefined
            ? `took ${what} out of its project`
            : `moved ${what} to the project "${action.to}"`;
        }
        case "workspace": {
          return `moved ${what} to ${shellPath(action.to)}`;
        }
      }
    }
    case "model changed": {
      return `changed the model of ${what} to ${action.to}`;
    }
    case "renamed": {
      return action.from === undefined
        ? `renamed ${what}`
        : `renamed the ${action.thing} "${action.from}" to "${action.name}"`;
    }
    case "cleared": {
      return `cleared ${what}${action.to === undefined ? "" : ` (${action.to})`}`;
    }
    case "undone": {
      return `undid what an agent changed in ${what}`;
    }
    case "removed": {
      switch (action.thing) {
        case "project":
        case "workspace": {
          return `deleted ${what}`;
        }
        case "bookmark":
        case "bookmarks":
        case "extension": {
          return `removed ${what}`;
        }
      }
    }
    case "forgotten": {
      return `forgot ${what}`;
    }
    case "added":
    case "archived":
    case "created":
    case "opened":
    case "put back":
    case "restored":
    case "turned off":
    case "turned on":
    case "unarchived": {
      return `${action.did} ${what}`;
    }
  }
}
