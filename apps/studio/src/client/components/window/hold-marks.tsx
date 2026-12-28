import { CountedMark } from "@/client/components/counted-mark";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { Favicon } from "@/client/components/favicon";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { iconHostOf, useIconlessHosts } from "@/client/lib/favicon-url";
import { registrableDomainOf } from "@/shared/registrable-domain";
import { extensionOf } from "@/shared/rendered-kinds";
import { fork, unique } from "radashi";
import { type ReactNode } from "react";

import { AppIcon } from "./app-icon";
import { type AppsBySlug, isSiteOf } from "./apps-by-slug";
import { shownName, withoutWww } from "@instrument-org/shared";

/** One thing a chat made or used, with the mark it is drawn as. */
interface Hold {
  icon: ReactNode;
  /** A site's hosts are one mark with no count: how many of them a chat was on says nothing. */
  kind: "app" | "file" | "site";
  /** What its mark is, the same for holds one mark stands for (every Markdown file, every host of a site). */
  markKey: string;
  /** What the hold is called: the app's name, the file's name, the site's host. Never a path. */
  name: string;
}

/** Holds drawn as one mark, with how many there are beside it. */
interface MarkRun {
  /** The first of them, whose mark the run has. */
  item: Hold;
  key: string;
  names: string[];
}

/** How many marks a line shows. */
const MARKS_SHOWN = 5;

/** How many of them are apps and sites, whatever files the chat has: they tell it from others that made the same kinds. */
const APPS_AND_SITES_SHOWN = 2;

/**
 * What a chat has made and used, as marks on a line of it: the files as their
 * type's icons, the apps as theirs, the sites as their favicons, a handful of
 * them. Holds that wear the same mark (five Markdown files) are one mark and
 * their count, a site's hosts one mark with none, and each mark names what it
 * stands for on hover. They are pictures: a press on one is a press on the row.
 */
export function HoldMarks({
  appsBySlug,
  holds,
}: {
  appsBySlug: AppsBySlug;
  holds: { apps: string[]; files: string[]; sites: string[] };
}) {
  // Read live rather than kept per row: a site whose first lookup failed and
  // that is given an icon a moment later, as when the chat opens it in a
  // browser tab, comes back into the row.
  const iconless = useIconlessHosts();
  const items: Hold[] = [
    // The newest first, so what the chat made last is what has a mark.
    ...holds.files.toReversed().map((path) => ({
      icon: path.endsWith("/") ? (
        <SystemFolderIcon className="size-4" />
      ) : (
        <FileTypeIcon className="size-4" fileName={shownName(path)} />
      ),
      markKey: path.endsWith("/")
        ? "folder"
        : `file:${extensionOf(shownName(path))}`,
      kind: "file" as const,
      name: shownName(path),
    })),
    ...holds.apps.map((slug): Hold => {
      const app = appsBySlug.get(slug);
      return {
        icon: (
          <AppIcon
            name={app?.name ?? slug}
            icon={app?.icon}
            site={app?.site}
            size="sm"
          />
        ),
        // Once for a service, whichever of its accounts the chat used.
        markKey: `app:${app?.service ?? slug}`,
        kind: "app",
        name: app?.title ?? app?.name ?? slug,
      };
    }),
    // A site with no icon anywhere is left out rather than drawn as a globe:
    // a row of globes says nothing about which sites the chat reached. So is
    // a site of an app the chat holds, which the app's mark already stands for.
    ...unique(
      holds.sites
        .toReversed()
        .filter((site) => !iconless.has(iconHostOf(addressOf(site))))
        .filter(
          (site) =>
            !holds.apps.some((slug) =>
              isSiteOf(hostOf(site), appsBySlug.get(slug)),
            ),
        ),
      (site) => withoutWww(hostOf(site)),
    ).map((site) => ({
      icon: <Favicon className="size-4" url={addressOf(site)} />,
      kind: "site" as const,
      markKey: `site:${registrableDomainOf(iconHostOf(addressOf(site)))}`,
      name: withoutWww(hostOf(site)),
    })),
  ];
  if (items.length === 0) {
    return null;
  }
  const runs = items.reduce<MarkRun[]>((all, item) => {
    const run = all.find((each) => each.key === item.markKey);
    if (run) {
      run.names.push(item.name);
    } else {
      all.push({ item, key: item.markKey, names: [item.name] });
    }
    return all;
  }, []);
  const [files, appsAndSites] = fork(runs, (run) => run.item.kind === "file");
  const appsAndSitesShown = Math.min(
    appsAndSites.length,
    Math.max(APPS_AND_SITES_SHOWN, MARKS_SHOWN - files.length),
  );
  const marked = [
    ...files.slice(0, MARKS_SHOWN - appsAndSitesShown),
    ...appsAndSites.slice(0, appsAndSitesShown),
  ];
  return (
    <span className="flex shrink-0 items-center gap-1" data-slot="holds">
      {marked.map(({ item, key, names }) => (
        <Tooltip key={key}>
          <TooltipTrigger asChild>
            <span className="flex h-4 shrink-0 items-center">
              <CountedMark count={item.kind === "site" ? 1 : names.length}>
                <span className="grid size-4 place-items-center">
                  {item.icon}
                </span>
              </CountedMark>
            </span>
          </TooltipTrigger>
          <TooltipContent>{names.join(", ")}</TooltipContent>
        </Tooltip>
      ))}
    </span>
  );
}

/** A site as somewhere the browser can go: a hostname is opened over https. */
function addressOf(site: string) {
  return URL.canParse(site) ? site : `https://${site}`;
}

/** A site as its name alone: the host, with the address's machinery left off. */
function hostOf(site: string) {
  return URL.canParse(site) ? new URL(site).host : site;
}
