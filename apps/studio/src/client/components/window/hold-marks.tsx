import { CountedMark } from "@/client/components/counted-mark";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { Favicon } from "@/client/components/favicon";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { iconHostOf, useIconlessHosts } from "@/client/lib/favicon-url";
import { type OpenTarget } from "@/shared/open-target";
import { type ChatId } from "@instrument-org/workspace/client";
import { registrableDomainOf } from "@/shared/registrable-domain";
import { extensionOf } from "@/shared/rendered-kinds";
import { fork, unique } from "radashi";
import { type ReactNode, type SyntheticEvent } from "react";

import { AppIcon } from "./app-icon";
import { type AppsBySlug, isSiteOf } from "./apps-by-slug";
import { useOwnApps } from "./use-own-apps";
import { shownName, withoutWww } from "@instrument-org/shared";

/** One thing a chat made or used, with the mark it is drawn as and where it opens. */
interface Hold {
  icon: ReactNode;
  /** Whether it is a site, whose hosts are one mark with no count: how many of them a chat was on says nothing. */
  isSite?: boolean;
  key: string;
  /** What its mark is, the same for holds one mark stands for (every Markdown file, every host of a site). */
  markKey: string;
  /** What the hold is called: the app's name, the file's name, the site's host. Never a path. */
  name: string;
  target: OpenTarget;
}

/** Holds drawn as one mark, with how many there are beside it. */
interface MarkRun {
  /** The first of them, whose mark and opener the run wears. */
  item: Hold;
  key: string;
  names: string[];
}

/** How many marks a line shows; the list they open has the rest. */
const MARKS_SHOWN = 5;

/** How many of them are apps and sites, whatever files the chat has: they tell it from others that made the same kinds. */
const APPS_AND_SITES_SHOWN = 2;

/**
 * What a chat has made and used, as marks on a line of it: the files as their
 * type's icons, the apps as theirs, the sites as their favicons, a handful of
 * them. Holds that wear the same mark (five Markdown files) are one mark and
 * their count, a site's hosts one mark with none, and each mark names what it
 * stands for on hover. Pressed, the
 * marks are one button that lists every hold by name, those with no mark here
 * among them. In the list a file opens where the surface says, and answers a
 * middle click, a modified click, and a right click the way every openable
 * thing does. None of it reaches the row underneath, and nothing here moves
 * when the row is hovered.
 */
export function HoldMarks({
  appsBySlug,
  chatId,
  holds,
}: {
  appsBySlug: AppsBySlug;
  /** The chat whose holds these are, which its files' paths are read against. */
  chatId: ChatId;
  holds: { apps: string[]; files: string[]; sites: string[] };
}) {
  // Read live rather than kept per row: a site whose first lookup failed and
  // that is given an icon a moment later, as when the chat opens it in a
  // browser tab, comes back into the row.
  const iconless = useIconlessHosts();
  const ownApps = useOwnApps();
  const items: Hold[] = [
    // The newest first, so what the chat made last is what has a mark.
    ...holds.files.toReversed().map((path) => ({
      icon: path.endsWith("/") ? (
        <SystemFolderIcon className="size-4" />
      ) : (
        <FileTypeIcon className="size-4" fileName={shownName(path)} />
      ),
      key: `file:${path}`,
      markKey: path.endsWith("/")
        ? "folder"
        : `file:${extensionOf(shownName(path))}`,
      name: shownName(path),
      target: { chatId, kind: "path" as const, path },
    })),
    ...holds.apps.map((slug): Hold => {
      const app = appsBySlug.get(slug);
      // Its website where it has one, its page in Instrument otherwise.
      const website = ownApps.find((own) => own.slug === slug)?.opensAt;
      return {
        icon: (
          <AppIcon
            name={app?.name ?? slug}
            icon={app?.icon}
            site={app?.site}
            size="sm"
          />
        ),
        key: `app:${slug}`,
        // Once for a service, whichever of its accounts the chat used.
        markKey: `app:${app?.service ?? slug}`,
        name: app?.title ?? app?.name ?? slug,
        target:
          website === undefined
            ? { href: `/apps/${slug}`, kind: "screen" }
            : { kind: "page", url: website },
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
      isSite: true,
      key: `site:${site}`,
      markKey: `site:${registrableDomainOf(iconHostOf(addressOf(site)))}`,
      name: withoutWww(hostOf(site)),
      target: { kind: "page" as const, url: addressOf(site) },
    })),
  ];
  const gesturesFor = useGesturesFor();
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
  const [files, appsAndSites] = fork(
    runs,
    (run) => run.item.target.kind === "path",
  );
  const appsAndSitesShown = Math.min(
    appsAndSites.length,
    Math.max(APPS_AND_SITES_SHOWN, MARKS_SHOWN - files.length),
  );
  const marked = [
    ...files.slice(0, MARKS_SHOWN - appsAndSitesShown),
    ...appsAndSites.slice(0, appsAndSitesShown),
  ];
  const openOf = (item: Hold) => {
    const gestures = gesturesFor(item.target);
    const clicks = gestures.opening(() => {
      gestures.destinations.find((candidate) => candidate.id === "open")?.run();
    });
    return {
      onAuxClick: gestures.onAuxClick,
      onClick: clicks.onClick,
      onContextMenu: gestures.onContextMenu,
    };
  };
  return (
    <span
      className="flex shrink-0"
      data-slot="holds"
      // A right click is left to reach the row, whose menu answers over a mark.
      onAuxClick={stopHere}
      onClick={stopHere}
      onKeyDown={stopHere}
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            aria-label="Files, apps and sites"
            className="-mx-1 flex h-5 items-center gap-1 rounded-md px-1 hover:bg-foreground/8 data-[state=open]:bg-foreground/8"
            type="button"
          >
            {marked.map(({ item, key, names }) => (
              <Tooltip key={key}>
                <TooltipTrigger asChild>
                  <span className="flex h-4 shrink-0 items-center">
                    <CountedMark count={item.isSite ? 1 : names.length}>
                      <span className="grid size-4 place-items-center">
                        {item.icon}
                      </span>
                    </CountedMark>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{names.join(", ")}</TooltipContent>
              </Tooltip>
            ))}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-64 p-1"
          maxHeight="20rem"
          // The list itself, with no ring on its first file. Left on nothing,
          // the keyboard would go to the page or composer behind.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
        >
          <div className="flex max-h-full flex-col overflow-y-auto scroll-fade-y">
            {items.map((item) =>
              item.target.kind === "path" ? (
                <button
                  className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-accent"
                  data-slot="hold"
                  key={item.key}
                  type="button"
                  {...openOf(item)}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                </button>
              ) : (
                <span
                  className="flex h-7 w-full items-center gap-2 px-2 text-xs text-muted-foreground"
                  data-slot="hold"
                  key={item.key}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                </span>
              ),
            )}
          </div>
        </PopoverContent>
      </Popover>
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

/** Keeps a mark's gesture from reaching the row it sits on, which would open the chat as well. */
function stopHere(event: SyntheticEvent) {
  event.stopPropagation();
}
