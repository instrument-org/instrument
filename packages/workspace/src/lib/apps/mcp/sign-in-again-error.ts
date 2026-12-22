import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

import { type AuthorizationWhy } from "./oauth-provider";

/**
 * What a command meets when an MCP app's sign-in is gone and only the user can
 * give it again: its message says how, and where to go when that sign-in will
 * not take.
 */
export class SignInAgainError extends UnauthorizedError {
  constructor(
    message: string,
    /** What left the app without a sign-in it can use. */
    readonly why: Exclude<
      AuthorizationWhy,
      "refresh-unanswered"
    > = "no-sign-in",
  ) {
    super(message);
  }
}
