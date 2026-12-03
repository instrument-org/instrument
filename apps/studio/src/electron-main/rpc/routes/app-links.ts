import { opensHeld } from "@/electron-main/lib/held-opens";
import { base } from "@/electron-main/rpc/base";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import { isOtherAppLink } from "@/shared/app-links";
import { shell } from "electron";
import { z } from "zod";

/** The scheme a link to another app is remembered by, as its URL protocol (`slack:`). */
function schemeOf(url: string): string {
  return new URL(url).protocol;
}

/**
 * Opens a reply's link to another app, from a click on its chip, as a browser
 * hands one to the system: without `answer` only when the person chose to
 * always open its scheme, and otherwise answers `opened: false` for the chip
 * to ask. `always` remembers the scheme on this computer before opening.
 * Apart from `openExternalLink`, whose allowlist also guards what a page
 * navigates to without a click.
 */
export const openAppLink = base
  .input(
    z.object({
      answer: z.enum(["once", "always"]).optional(),
      url: z.string().refine(isOtherAppLink),
    }),
  )
  .output(z.object({ opened: z.boolean() }))
  .handler(async ({ input }) => {
    const preferences = getWorkspacePreferences();
    const scheme = schemeOf(input.url);
    const always = preferences.get("alwaysOpenAppLinkSchemes");
    if (!input.answer && !always.includes(scheme)) {
      return { opened: false };
    }
    if (input.answer === "always" && !always.includes(scheme)) {
      preferences.set("alwaysOpenAppLinkSchemes", [...always, scheme]);
    }
    if (!opensHeld("external", input.url)) {
      await shell.openExternal(input.url);
    }
    return { opened: true };
  });

/** Asks again before opening links of `scheme` (`slack:`), from Settings. */
export const forgetAlwaysOpenAppLinks = base
  .input(z.object({ scheme: z.string().min(1) }))
  .handler(({ input }) => {
    const preferences = getWorkspacePreferences();
    preferences.set(
      "alwaysOpenAppLinkSchemes",
      preferences
        .get("alwaysOpenAppLinkSchemes")
        .filter((scheme) => scheme !== input.scheme),
    );
  });
