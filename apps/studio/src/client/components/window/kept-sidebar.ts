import { readKept, writeKept } from "@/client/lib/kept-state";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { isEqual } from "radashi";
import { z } from "zod";

import type { AppOfSlug } from "./apps-by-slug";
import type { Project } from "./chats";
import type { RowLines } from "./row-lines";

/** The key a window keeps what its sidebar's rows say under. */
const SIDEBAR_KEY = "sidebar.v1";

const KeptProjectSchema = z.object({
  about: z.string().optional(),
  aliasOf: z.string().optional(),
  color: z.string().optional(),
  created: z.coerce.date(),
  emoji: z.string().optional(),
  folderMissing: z.enum(["notFound", "notOnThisComputer"]).optional(),
  icon: z.string().optional(),
  id: z.string(),
  name: z.string(),
  retired: z.boolean().optional(),
}) satisfies z.ZodType<Project>;

const KeptAppSchema = z.object({
  home: z.string().optional(),
  icon: z.string().optional(),
  local: z.boolean().optional(),
  name: z.string(),
  site: z.string().optional(),
  slug: z.string(),
  title: z.string().optional(),
});

/** A chat's second line, and whether its title is bold; none kept for a chat at work, which a launch finds stopped. */
const KeptLineSchema = z.object({
  line: z.string(),
  strong: z.boolean(),
  tone: z.enum(["ask", "fail", "news", "quiet"]),
}) satisfies z.ZodType<Pick<RowLines, "line" | "strong" | "tone">>;

const KeptSidebarSchema = z.object({
  apps: z.array(KeptAppSchema),
  chats: z.array(
    z.object({
      id: ChatIdSchema,
      second: KeptLineSchema.optional(),
      title: z.string(),
    }),
  ),
  /** Every project, as the project list last had them; none until it is read. */
  projects: z.array(KeptProjectSchema).optional(),
  tasks: z.array(z.object({ id: StoreId.SessionSchema, title: z.string() })),
});

export type KeptSidebar = z.output<typeof KeptSidebarSchema>;

const NOTHING_KEPT: KeptSidebar = { apps: [], chats: [], tasks: [] };

/** What was last read of the kept value, parsed once for every row that asks. */
let lastRead: undefined | { kept: KeptSidebar; raw: unknown };

/**
 * What this window's sidebar last said of what its tabs stand on. The tabs
 * are in a window's first render, and what names them is read from the
 * workspace, seconds later on a slow disk, so until each read lands its rows
 * say what they last did.
 */
export function keptSidebar(): KeptSidebar {
  const raw = readKept(WINDOW_KEPT_FILE, SIDEBAR_KEY);
  if (lastRead === undefined || lastRead.raw !== raw) {
    lastRead = {
      kept: KeptSidebarSchema.safeParse(raw).data ?? NOTHING_KEPT,
      raw,
    };
  }
  return lastRead.kept;
}

/** Keeps what the sidebar says for the window's next launch, where it changed. */
export function keepSidebar(now: KeptSidebar) {
  if (!isEqual(now, keptSidebar())) {
    writeKept(WINDOW_KEPT_FILE, SIDEBAR_KEY, now);
  }
}

/** An app a tab stands on, as `keptSidebar` has it. */
export function keptApps(): [string, AppOfSlug][] {
  return keptSidebar().apps.map(({ site, slug, ...app }) => [
    slug,
    { ...app, site },
  ]);
}
