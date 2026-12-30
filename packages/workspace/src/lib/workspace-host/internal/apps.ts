import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { accountLooks } from "../../apps/account-look";
import { appSteps } from "../../apps/app-steps";
import { type AppSlug } from "../../apps/manifest";
import { signedInOnSite } from "../../apps/settle-connection";
import { markSignedOutOfSite } from "../../apps/signed-out-of-site";
import { loadApp } from "../../apps/store";
import { siteSignInFinished } from "../../chat/watch-site-sign-in";

/**
 * `signal`, aborting too once `timeoutMs` passes: a call over a port always
 * has a signal, so a deadline kept only for a call with none never applies.
 */
function untilSignalOrTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * What main asks and tells of the apps for its own part in them: the pictures
 * it draws, the card of steps beside another app, and the browser's sign-ins.
 */
export const apps = {
  /** The picture kept for the account the app `slug` is signed in to, for main to draw (`accountPictureUrl`). */
  accountPicture: base
    .input(type<{ slug: AppSlug }>())
    .handler(async ({ context, input: { slug } }) => {
      const loaded = await loadApp(slug);
      return loaded.isOk()
        ? (await accountLooks(context.services.apps, [loaded.value])).get(slug)
            ?.picture
        : undefined;
    }),
  /**
   * Where the steps of an app's way stand now (`appSteps`), looked at until
   * the call's signal aborts or `timeoutMs` passes.
   */
  appSteps: base
    .input(type<{ slug: string; taken?: number[]; timeoutMs: number }>())
    .handler(({ context, input, signal }) =>
      appSteps(
        context.services.apps,
        input.slug,
        untilSignalOrTimeout(signal, input.timeoutMs),
        new Set(input.taken),
      ),
    ),
  /** Marks signed out every app the data of `site`, or of all sites, signed in (`markSignedOutOfSite`). */
  markSignedOutOfSite: base
    .input(type<{ site: string | undefined }>())
    .handler(({ context, input }) =>
      markSignedOutOfSite(context.services.apps, input.site),
    ),
  /** The person signed in on the app's site, whose sign-in left cookies on `cookieSites` (`signedInOnSite`). */
  signedInOnSite: base
    .input(type<Parameters<typeof signedInOnSite>[2] & { slug: string }>())
    .handler(async ({ context, errors, input: { slug, ...signedIn } }) => {
      const loaded = await loadApp(slug);
      if (loaded.isErr()) {
        throw errors.NOT_FOUND({ message: loaded.error.message });
      }
      await signedInOnSite(context.services.apps, loaded.value, signedIn);
    }),
  /**
   * Whether the person has signed in on a web app's site for a chat's card,
   * answered once its page shows it or nothing is left to watch
   * (`siteSignInFinished`), so it can be as long as the sign-in takes.
   */
  siteSignInFinished: base
    .input(type<Parameters<typeof siteSignInFinished>[1]>())
    .handler(({ context, input }) =>
      siteSignInFinished(context.services, input),
    ),
};
