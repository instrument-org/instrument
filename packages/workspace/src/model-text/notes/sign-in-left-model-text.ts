import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { APP_COMMAND } from "../commands/app-command";
import { systemNote } from "./system-note";

/**
 * The note on a message the person wrote past a sign-in card still waiting
 * on web apps: they may have signed in on the site and said so here rather
 * than pressing Done, which the app's record learns only from the agent.
 */
export function signInLeftModelNote(
  data: SessionMessageDataPart.SignInLeftDataPart,
): string {
  const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
    data.apps.map((app) => app.name),
  );
  const commands = data.apps
    .map((app) => `\`${APP_COMMAND.name} site ${app.slug} signed-in\``)
    .join(", ");
  return systemNote`The sign-in card for ${names} is no longer waiting. If this message says the user signed in, look at each site's tab; for one that loads signed in, record it (${commands}) so the app is connected.`;
}
