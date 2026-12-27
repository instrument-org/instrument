import { webContents } from "electron";
import { z } from "zod";

import { guests, isTabGuest } from "./guest-registry";

/** How long a page has to answer before its names are left out. */
const READ_MS = 1_000;

/** What a page calls its site, in its own frame: the meta tags that name it and its title. */
const READ_SITE_NAMES = `(() => {
  const meta = (selector) => document.querySelector(selector)?.getAttribute("content") ?? undefined;
  return {
    applicationName: meta('meta[name="application-name"]'),
    siteName: meta('meta[property="og:site_name"]'),
    title: document.title,
  };
})()`;

const SiteNamesSchema = z.object({
  applicationName: z.string().optional(),
  siteName: z.string().optional(),
  title: z.string().optional(),
});

/**
 * What a page open in a tab at `url` calls its site, for naming an app made
 * from it: nothing where no tab is at that address or the page doesn't
 * answer in time.
 */
export async function readSiteNames(
  url: string,
): Promise<z.output<typeof SiteNamesSchema>> {
  const page = webContents
    .getAllWebContents()
    .find(
      (contents) =>
        !contents.isDestroyed() &&
        isTabGuest(guests.get(contents.id)) &&
        contents.getURL() === url,
    );
  if (page === undefined) {
    return {};
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw: unknown = await Promise.race([
      page.mainFrame.executeJavaScript(READ_SITE_NAMES),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, READ_MS);
      }),
    ]);
    return SiteNamesSchema.safeParse(raw).data ?? {};
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
