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
import { cn } from "@/client/lib/utils";
import { extensionOf } from "@/shared/rendered-kinds";
import { type ReactNode, type SyntheticEvent } from "react";

import { AppIcon } from "./app-icon";
import { type AppsBySlug, isSiteOf } from "./apps-by-slug";
import { useOwnApps } from "./use-own-apps";
import { shownName, withoutWww } from "@instrument-org/shared";

/** One thing a chat made or used, with the mark it is drawn as and where it opens. */
interface Hold {
  icon: ReactNode;
  key: string;
  /** What its mark is, the same for holds drawn alike (every Markdown file). */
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

/**
 * What a chat has made and used, as marks on a line of it: the apps as
 * their icons, the files as their type's, the sites as their favicons, a
 * handful and then a count that opens every hold by name. Holds that
 * wear the same mark (five Markdown files) are one mark and their count. A
 * mark names itself on hover and opens nothing. Behind the count, a file
 * opens where the surface says, and answers a middle click, a modified click,
 * and a right click the way every openable thing does. None of it reaches the
 * row underneath, and nothing here moves when the row is hovered.
 */
export function HoldMarks({
  appsBySlug,
  chatId,
  className,
  holds,
  most = 5,
}: {
  appsBySlug: AppsBySlug;
  /** The chat whose holds these are, which its files' paths are read against. */
  chatId: ChatId;
  className?: string;
  holds: { apps: string[]; files: string[]; sites: string[] };
  /** How many marks there are before the rest fold into a count. */
  most?: number;
}) {
  // Read live rather than kept per row: a site whose first lookup failed and
  // that is given an icon a moment later, as when the chat opens it in a
  // browser tab, comes back into the row.
  const iconless = useIconlessHosts();
  const ownApps = useOwnApps();
  const items: Hold[] = [
    // The newest first, so what the chat made last is what shows before
    // the count folds the rest away.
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
    ...holds.sites
      .toReversed()
      .filter((site) => !iconless.has(iconHostOf(addressOf(site))))
      .filter(
        (site) =>
          !holds.apps.some((slug) =>
            isSiteOf(hostOf(site), appsBySlug.get(slug)),
          ),
      )
      .map((site) => ({
        icon: <Favicon className="size-4" url={addressOf(site)} />,
        key: `site:${site}`,
        markKey: `site:${site}`,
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
  const marked = runs.slice(0, most);
  const folded =
    items.length - marked.reduce((sum, run) => sum + run.names.length, 0);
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
      className={cn("flex shrink-0 items-center gap-0.5", className)}
      data-slot="holds"
      // A right click is left to reach the row, whose menu answers over a mark.
      onAuxClick={stopHere}
      onClick={stopHere}
      onKeyDown={stopHere}
    >
      {marked.map(({ item, names }) => (
        // A mark says what the chat used; it is the chat's face rather than a
        // door, so it names itself on hover and opens nothing, and it is out
        // of the tab order.
        <Tooltip key={item.key}>
          <TooltipTrigger asChild>
            <button
              className="flex h-4 shrink-0 cursor-default items-center gap-0.5"
              data-inert=""
              tabIndex={-1}
              type="button"
            >
              <CountedMark count={names.length}>
                <span className="grid size-4 place-items-center">
                  {item.icon}
                </span>
              </CountedMark>
            </button>
          </TooltipTrigger>
          <TooltipContent>{names.join(", ")}</TooltipContent>
        </Tooltip>
      ))}
      {folded > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              className="h-5 shrink-0 rounded-sm px-1 text-[10px] font-medium text-muted-foreground hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground"
              type="button"
            >
              +{folded}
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
      )}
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
