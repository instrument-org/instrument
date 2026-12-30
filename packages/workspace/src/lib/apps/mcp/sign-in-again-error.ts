import { type AuthorizationWhy } from "./oauth-provider";

/**
 * What a command meets when an MCP app's sign-in is gone and only the user can
 * give it again: its message says how, and where to go when that sign-in will
 * not take. A connect that fails with it reads as unauthorized, as one that
 * fails with the SDK's `UnauthorizedError` does (`authFailure` in
 * `client.ts`). It imports nothing of the MCP SDK, so main, which restores it
 * when it crosses from the host (`wire-error.ts`), loads none of the SDK.
 */
export class SignInAgainError extends Error {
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
