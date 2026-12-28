import { APP_NAME } from "@instrument-org/shared";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { adminAnswerText } from "./admin-command-model-text";
import { systemNote } from "./system-note";
import { LOCATION_COMMAND } from "../commands/location-command";
import { WAIT_CARD_WORDS } from "../../lib/screen-words";
import { TOOL_NAMES } from "../../tools/name";

/**
 * The note a permission answer wakes the agent with: what the person said
 * to the card its work raised, and what to do now, since nobody typed.
 */
export function permissionAnswerModelNote(
  data: SessionMessageDataPart.PermissionAnswerDataPart,
): string {
  if (data.kind === "page") {
    return systemNote`${pageAnswer(data)}`;
  }
  if (data.kind === "admin") {
    return systemNote`${adminAnswerText(data)}`;
  }
  if (data.kind === "location") {
    return systemNote`${locationAnswer(data)}`;
  }
  const what =
    data.kind === "app"
      ? data.target
      : `the ${data.file ? "file" : "folder"} ${data.target}`;
  const said =
    data.answer === "declined" && data.macosPrivate
      ? `The person allowed ${what}, but macOS keeps it to its own app: only Full Disk Access opens it, which ${APP_NAME} never asks for. Don't ask for it again. Carry on without it, and say in a line what you skipped because of it.`
      : data.answer === "declined"
        ? data.kind === "folder" && !data.file
          ? `The person said not now to ${what}. If you needed only a file or a few in it, call ${TOOL_NAMES.pickFiles} now so they can choose those themselves, rather than asking in words. Otherwise carry on without it, and say in a line what you skipped because of it.`
          : `The person said not now to ${what}. Carry on without it, and say in a line what you skipped because of it.`
        : data.through === "windows-protection"
          ? `The person let ${APP_NAME} through Windows ransomware protection for ${what}. Run again what needed it.`
          : data.through === "macos"
            ? `macOS now lets ${APP_NAME} into ${what}. Run again what needed it.`
            : data.home
              ? `The person allowed their whole home folder in this chat, ${data.target} included. The folders in it that ask first still ask. Run again what needed it.`
              : `The person allowed ${what}${data.answer === "always" ? " for every chat" : " in this chat"}. Run again what needed it.`;
  return systemNote`${said}`;
}

/** What the person did on a page of the chat's the agent waited on them in. */
function pageAnswer({
  answer,
  checkPassed,
  closed,
  page,
  pageFinished,
  target,
}: SessionMessageDataPart.PermissionAnswerDataPart): string {
  const shown = page
    ? `${page.url}${page.title ? ` ("${page.title}")` : ""}`
    : undefined;
  const now = closed
    ? ` That tab is closed${shown ? `; it was at ${shown} when you asked` : ""}.`
    : shown
      ? ` It is now at ${shown}.`
      : "";
  const look = closed
    ? "Look at the chat's open tabs before going on"
    : "Look at the page before going on";
  if (answer === "declined") {
    return `The user skipped what you waited on them for in tab ${target}.${now} Carry on without it, and say in a line what that left out.`;
  }
  if (pageFinished) {
    return `The page in tab ${target} looks like the user has finished what you waited on them for, so the card closed by itself; they pressed nothing.${now} ${look}, and wait on them there again if something is still theirs to do.`;
  }
  return checkPassed
    ? `The human check in tab ${target} is gone, so the card closed by itself.${now} ${look}.`
    : `The user pressed ${WAIT_CARD_WORDS.done} on tab ${target}.${now} ${look}, since ${WAIT_CARD_WORDS.done} says only that they finished.`;
}

/** What the person said to sharing their approximate location. */
function locationAnswer({
  answer,
}: SessionMessageDataPart.PermissionAnswerDataPart): string {
  return answer === "declined"
    ? "The user didn't allow their location. Ask them where they are (a city is enough) rather than guessing from the time zone."
    : `The user allowed their approximate location${answer === "always" ? " for every chat" : " in this chat"}. Run \`${LOCATION_COMMAND.name}\` again for it.`;
}
