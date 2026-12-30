import {
  directoryIconUrl,
  macAppIconUrl,
  ownAppIconUrl,
} from "@instrument-org/shared/app-icon";

import { catalogEntryForApp, catalogEntryIconApp } from "./catalog";
import { type AppManifest, type AppSlug } from "./manifest";

/** What an app's icon is named from, beside the app itself. */
interface IconSources {
  /** The directory's shipped icons, by slug, each the file it is in (`readDirectoryIcons`). */
  directoryIcons: ReadonlyMap<string, string>;
  /** How macOS styles its apps' icons now; none off macOS, where no Mac app has one. */
  macIconStyle: string | undefined;
}

/**
 * The address an app is drawn from: its own icon, else its Mac app's, else
 * the icon the directory's entry for the service it reaches is drawn with;
 * undefined leaves the site's to draw. Whether the Mac app is installed is
 * found when a window loads the address, which then has the next one drawn.
 */
export function appIconUrl(
  {
    manifest,
    ownIconVersion,
    slug,
  }: {
    manifest: AppManifest;
    /** `pictureVersion` of the app's own icon, where it has one. */
    ownIconVersion: string | undefined;
    slug: AppSlug;
  },
  { directoryIcons, macIconStyle }: IconSources,
): string | undefined {
  const macAppIcon = (bundleId: string | undefined, or?: string) =>
    bundleId === undefined || macIconStyle === undefined
      ? or
      : macAppIconUrl({ bundleId, or, style: macIconStyle });
  const entry = catalogEntryForApp(slug, manifest);
  const file = entry && directoryIcons.get(entry.slug);
  const directory =
    file === undefined
      ? entry && macAppIcon(catalogEntryIconApp(entry))
      : directoryIconUrl(file);
  const others = macAppIcon(
    manifest.type === "web" ? undefined : manifest.macApp,
    directory,
  );
  return ownIconVersion === undefined
    ? others
    : ownAppIconUrl({ or: others, slug, version: ownIconVersion });
}
