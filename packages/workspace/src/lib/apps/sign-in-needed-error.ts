import { signInAgain } from "../../model-text/commands/app-ways-model-text";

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
    super(signInAgain(slug, webUrl), options);
  }
}
