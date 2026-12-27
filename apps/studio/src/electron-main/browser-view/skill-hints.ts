import { webContents, type WebContents } from "electron";
import { z } from "zod";

import { type PageSkillHints } from "@/shared/skill-sources";

import { guests, isTabGuest } from "./guest-registry";

/** Its own world, so the page's scripts can neither see the read nor change what it finds. */
const HINTS_WORLD = 1082;
/** How long a page still loading is waited for before it is read as it is. */
const LOAD_WAIT_MS = 5_000;
/** How long the read itself may take. */
const READ_MS = 1_000;

/**
 * What a page shows that could name a skill: the text of its code blocks,
 * where install commands are, and the links that point at a SKILL.md or a
 * skills folder on GitHub, each list bounded.
 */
const READ_HINTS = `(() => {
  const code = [...document.querySelectorAll("pre, code")]
    .map((element) => (element.textContent || "").slice(0, 2000))
    .filter((text) => /skills|plugin/.test(text))
    .slice(0, 40);
  const links = [...document.querySelectorAll("a[href]")]
    .map((anchor) => anchor.href)
    .filter((href) => /SKILL\\.md$|github\\.com\\/[^/]+\\/[^/]+\\/tree\\/[^#?]*skills/i.test(href))
    .slice(0, 40);
  return { code, links };
})()`;

const HintsSchema = z.object({
  code: z.array(z.string()),
  links: z.array(z.string()),
});

/** Resolves once a main-frame load under way stops, or at the wait's end. */
async function loadSettled(page: WebContents): Promise<void> {
  if (page.isDestroyed() || !page.isLoadingMainFrame()) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      if (!page.isDestroyed()) {
        page.off("did-stop-loading", done);
        page.off("did-fail-load", done);
      }
      resolve();
    };
    const timer = setTimeout(done, LOAD_WAIT_MS);
    page.once("did-stop-loading", done);
    page.once("did-fail-load", done);
    page.once("destroyed", done);
  });
}

/** How often a guest at the address is looked for while none is there yet. */
const LOOK_MS = 200;

/**
 * The guest showing `url`, waiting up to the load wait for one to get
 * there: a tab takes its new address before its guest commits the
 * navigation, or before a new tab's guest exists, so the strip can ask
 * first.
 */
async function pageAt(url: string): Promise<WebContents | undefined> {
  const until = Date.now() + LOAD_WAIT_MS;
  for (;;) {
    const page = webContents
      .getAllWebContents()
      .find(
        (contents) =>
          !contents.isDestroyed() &&
          isTabGuest(guests.get(contents.id)) &&
          contents.getURL() === url,
      );
    if (page !== undefined || Date.now() >= until) {
      return page;
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
}

/**
 * What the page open in a tab at `url` shows about skills, once it has
 * loaded: nothing where no tab is at that address or the page doesn't
 * answer in time.
 */
export async function readSkillHints(
  url: string,
): Promise<PageSkillHints | undefined> {
  const page = await pageAt(url);
  if (page === undefined) {
    return undefined;
  }
  await loadSettled(page);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw: unknown = await Promise.race([
      // Cast: Electron types the script's answer as `any`.
      page.executeJavaScriptInIsolatedWorld(HINTS_WORLD, [
        { code: READ_HINTS },
      ]) as Promise<unknown>,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, READ_MS);
      }),
    ]);
    return HintsSchema.safeParse(raw).data;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
