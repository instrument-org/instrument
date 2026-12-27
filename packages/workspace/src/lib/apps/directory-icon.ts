import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { AppSlugSchema } from "./manifest";

/**
 * The directory's own icons, shipped with the app so a service is drawn with
 * its mark before anyone sets it up and without asking its site. Each is kept
 * in its service's folder in the directory package's `services/`, as
 * `icon.svg` or `icon.webp` beside the `icon.json` that says where it came
 * from, and shipped as one folder of `<slug>.svg` or `<slug>.webp`
 * (`assemble-directory.ts`).
 * `scripts/refresh-directory-icons.ts` fetches them from those sources;
 * nothing at runtime reads a source.
 *
 * Drawn after the app's own icon and its Mac app's, and before its site's
 * favicon, which stays the answer for an entry with no file here.
 */
export const DIRECTORY_ICONS_DIR_NAME = PACKAGED_RESOURCES.directoryIcons;

const PinnedSourceSchema = z.object({
  /** The light-theme file in the collection, relative to its root. */
  path: z.string(),
  /** The same mark drawn for a dark background, when the collection has one. */
  dark: z.string().optional(),
  /** A commit for a GitHub collection, a version for an npm one. */
  version: z.string(),
});

const DirectoryIconEntrySchema = z
  .discriminatedUnion("source", [
    PinnedSourceSchema.extend({ source: z.literal("svgl") }),
    PinnedSourceSchema.extend({ source: z.literal("logos") }),
    PinnedSourceSchema.extend({ source: z.literal("thesvg") }),
    PinnedSourceSchema.extend({ source: z.literal("lobe-icons") }),
    PinnedSourceSchema.extend({ source: z.literal("dashboard-icons") }),
    /** `path` is the icon's name in the `@iconify-json/logos` set. */
    PinnedSourceSchema.extend({ source: z.literal("iconify-logos") }),
    /** The App Store app whose artwork is the icon, by track id. */
    z.object({ id: z.number().int(), source: z.literal("app-store") }),
    /** A file the service's own site serves: its apple-touch-icon or SVG favicon. */
    z.object({ source: z.literal("site"), url: z.url() }),
  ])
  .and(
    z.object({
      /**
       * The collection's license for the file, or `trademark` for art taken
       * from the service itself. A license covers the file, never the mark.
       */
      license: z.string(),
      /** Why this entry was chosen by hand over what the source order gives. */
      override: z.string().optional(),
    }),
  );

const DirectoryIconManifestSchema = z.record(
  AppSlugSchema,
  DirectoryIconEntrySchema,
);

export type DirectoryIconEntry = z.output<typeof DirectoryIconEntrySchema>;

/** Where a service's icon came from, in its folder beside the icon. */
const ICON_INFO_FILE = "icon.json";

/**
 * Every icon's source, by slug: the `icon.json` in each service's folder of
 * `directoryDir` that has one.
 */
export async function readDirectoryIconSources(
  directoryDir: string,
): Promise<Record<string, DirectoryIconEntry>> {
  const sources: Record<string, unknown> = {};
  for (const slug of await fs.readdir(directoryDir)) {
    const text = await fs
      .readFile(path.join(directoryDir, slug, ICON_INFO_FILE), "utf8")
      .catch(() => undefined);
    if (text !== undefined) {
      sources[slug] = JSON.parse(text);
    }
  }
  return DirectoryIconManifestSchema.parse(sources);
}

/** A shipped icon's file name: a slug, then what kind of image it is. */
export const DIRECTORY_ICON_FILE_PATTERN =
  /^([a-z0-9][a-z0-9-]*)\.(?:svg|webp)$/;

/**
 * Every icon the directory ships, as the file each slug's is in. One read of
 * the folder: the files are fixed for the life of a build, so a caller keeps
 * the answer rather than asking per slug. Anything else in the folder (the
 * manifest) is not an icon and is left out.
 */
export async function readDirectoryIcons(
  iconsDir: string,
): Promise<Map<string, string>> {
  const icons = new Map<string, string>();
  for (const file of await fs.readdir(iconsDir)) {
    const slug = DIRECTORY_ICON_FILE_PATTERN.exec(file)?.[1];
    // A slug with both keeps the SVG, which is sharp at every size.
    if (slug && !icons.get(slug)?.endsWith(".svg")) {
      icons.set(slug, file);
    }
  }
  return icons;
}
