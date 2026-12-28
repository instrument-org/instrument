import { splitWay } from "../../lib/apps/app-ways";
import { type Role } from "../../lib/capabilities/define";
import { TOOL_NAMES } from "../../tools/name";
import { APP_COMMAND, APPS_ARE_THE_CHATS } from "../commands/app-command";

/**
 * The line an `agent-browser` result ends with when its tab is on the site
 * of an app that connects by a sign-in of its own (MCP or API) and needs the
 * user to sign in: the page's sign-in and the app's are separate. A page
 * signed in is the way in until a chat needs what only the app's sign-in
 * gives, which is the chat's to ask for.
 */
export function signedOutAppSiteModelNote({
  host,
  name,
  role,
  slug,
}: {
  host: string;
  name: string;
  role: Role;
  slug: string;
}): string {
  const { app, way } = splitWay(slug);
  const record = `Record what this page shows with \`${APP_COMMAND.name} site ${app} signed-in\` or \`signed-out\`.`;
  const next =
    role === "chat"
      ? `${record} Signed in, work here, and ask with ${TOOL_NAMES.connectApp} only for what the site can't do; signed out, ask with ${TOOL_NAMES.connectApp}.`
      : `${record} Signed in, work here. ${APPS_ARE_THE_CHATS}`;
  return `${host} is ${name}'s site. ${way === undefined ? "The app " : ""}"${slug}" needs the user to sign in, and signing in on this page does not connect it. ${next}\n`;
}
