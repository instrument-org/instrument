import { type Role } from "../../lib/capabilities/define";
import { TOOL_NAMES } from "../../tools/name";
import { APPS_ARE_THE_CHATS } from "../commands/app-command";

/**
 * The line an `agent-browser` result ends with when its tab is on the site
 * of an app that connects by a sign-in of its own (MCP or API) and needs the
 * user to sign in: the page's sign-in and the app's are separate, and the
 * app's is the chat's to ask for.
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
  const next =
    role === "chat"
      ? `To use ${name} through the app, ask with ${TOOL_NAMES.connectApp}.`
      : APPS_ARE_THE_CHATS;
  return `${host} is ${name}'s site. The app "${slug}" needs the user to sign in, and signing in on this page does not connect it. ${next}\n`;
}
