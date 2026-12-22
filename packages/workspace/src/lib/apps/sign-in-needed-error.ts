import { TOOL_NAMES } from "../../tools/name";
import { webInsteadCommand } from "./web-instead";

/**
 * Thrown when only a new sign-in by the user gets an API app a token again,
 * with the web named for when that sign-in will not take: `webUrl` is the
 * site the app's web sign-in starts at, where it has one.
 */
export class SignInNeededError extends Error {
  constructor(
    { slug, webUrl }: { slug: string; webUrl: string | undefined },
    options?: ErrorOptions,
  ) {
    super(
      `This app needs the user to sign in again. Ask with ${TOOL_NAMES.connectApp}; if that sign-in fails or is refused, sign in on the web instead: \`${webInsteadCommand(slug, webUrl)}\`, then ${TOOL_NAMES.connectApp}.`,
      options,
    );
  }
}
