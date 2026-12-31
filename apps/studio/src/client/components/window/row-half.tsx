import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { PageFavicon } from "@/client/components/favicon";
import { ShimmerSweep } from "@/client/components/shimmer-sweep";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { cn, osConventions } from "@/client/lib/utils";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { rpcClient } from "@/client/rpc/client";
import { bookmarksAtom } from "@/client/bookmarks/store";
import { versionLabel } from "@/client/lib/release-notes";
import { type ScreenName } from "@/shared/instrument-screens";
import { type Draft } from "@/shared/drafts";
import { safe } from "@orpc/client";
import { XIcon } from "@phosphor-icons/react/X";
import {
  type ChatId,
  parseBrowserTargetId,
} from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { createContext, type ReactNode, use, useEffect, useState } from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { chatListOptions } from "./chat-list-query";
import { ChatMark } from "./chat-mark";
import { type Chat, draftName } from "./chats";
import { useTasksOf } from "./child-tasks-query";
import { FadeTitle } from "./fade-title";
import { useFileTabTitles } from "./file-tab-titles";
import { keptSidebar } from "./kept-sidebar";
import { CaptureTabIcon, usePageCaptures } from "./page-capture-mark";
import { ScreenMark } from "./screen-mark";
import { useProjectsById } from "./projects-by-id";
import { RowActionBar } from "./row-action-bar";
import {
  chatRowLines,
  type LineTone,
  newTabLines,
  PAGE_START_LINES,
  type PageLoad,
  pageLines,
  placeLines,
  quiet,
  type RowLines,
  siteOf,
  taskLines,
} from "./row-lines";
import { useICloudApp, useKnownICloudApps } from "./computer-volumes";
import { type ScreenNames, screenIdentity } from "./screen-presentation";
import {
  chatOfTab,
  draftOfTab,
  projectPageOf,
} from "@/shared/window/tab-model";
import { tabTitle } from "./tab-title";
import { useTaskTitles } from "./task-titles";
import { locationCrumbs, type TabLocation, tasksOfHref } from "./tab-location";
import { useChatsUpIn, useTabDrafts } from "./window-tabs";

/**
 * What the sidebar's rows read beyond the window's tabs: every chat, the
 * drafts the tabs name, and, for a picture of the rows, how pages' loads stand. The window
 * reads the live ones; a picture gives its own.
 */
export interface RowSources {
  chats: readonly Chat[];
  drafts: readonly Draft[];
  /** How each page's last load stands, by its tab, in place of its guest's. */
  pageLoads?: ReadonlyMap<string, PageLoad>;
}

export const RowSourcesContext = createContext<null | RowSources>(null);

/** The rows' sources: a picture's own, else the window's chats and its tabs' drafts. */
export function useRowSources(): RowSources {
  const given = use(RowSourcesContext);
  const { data: chats = NO_CHATS } = useQuery({
    ...chatListOptions(),
    enabled: given === null,
  });
  const drafts = useTabDrafts();
  return given ?? { chats, drafts };
}

const NO_CHATS: readonly Chat[] = [];

/** The ink of each tone of a row's second line; `work` shimmers as the chat list's working line does. */
export const TONE_INK: Record<Exclude<LineTone, "work">, string> = {
  ask: "text-foreground",
  fail: "text-error-700 dark:text-error-300",
  news: "text-foreground/80",
  quiet: "text-muted-foreground",
};

/**
 * A row's height glides between two lines and one as the window crosses the
 * short mark, at the pace the side panel's rows move, so the rows under it
 * slide to their places. What is on the lines changes at once.
 */
export const ROW_HEIGHT_GLIDE =
  "motion-safe:in-data-group-list:transition-[height,min-height,padding] motion-safe:in-data-group-list:duration-160 motion-safe:in-data-group-list:ease-out";

/** The ink of a title that is the words typed in a new tab (`RowLines.isDraft`). */
export const DRAFT_INK = "text-foreground/70";

/** What a row's X closes: `label` names it. */
export interface RowClose {
  label: string;
  run: () => void;
}

/** A row half's two lines, its mark leading the first, and its X at the end. */
export function RowLinesView({
  close,
  isCloseShown = false,
  lines,
  mark,
}: {
  close?: RowClose | undefined;
  isCloseShown?: boolean;
  lines: RowLines;
  mark?: ReactNode;
}) {
  // The X stands at the half's end, centered on both lines.
  return (
    <div
      className="flex min-w-0 flex-1 basis-0 items-center gap-1"
      data-row-half=""
    >
      {/* A blank second line leaves the title centered in the same height. */}
      <div
        className={cn(
          "flex h-10 min-w-0 flex-1 flex-col justify-center short:in-data-group-list:h-6",
          ROW_HEIGHT_GLIDE,
        )}
      >
        <div className="flex h-5 min-w-0 items-center gap-1.5">
          {mark && (
            <span className="flex shrink-0 text-foreground/65">{mark}</span>
          )}
          <FadeTitle
            className={cn(
              "min-w-0 flex-1 text-[13px] leading-5",
              lines.strong
                ? "font-semibold text-foreground"
                : cn(
                    "font-medium",
                    lines.isDraft ? DRAFT_INK : "text-foreground/85",
                  ),
            )}
          >
            {lines.title}
          </FadeTitle>
        </div>
        {lines.line !== "" && (
          <div className="flex h-5 min-w-0 items-center text-[12px] leading-5">
            {lines.tone === "work" ? (
              // The chat list's working line: `shiny-text` is an inline-block,
              // which a parent's truncate cannot shrink, so it carries its own.
              <span className="shiny-text min-w-0 truncate [--shimmer-base:var(--muted-foreground)]">
                {lines.line}
                <ShimmerSweep text={lines.line} />
              </span>
            ) : (
              <span className={cn("min-w-0 truncate", TONE_INK[lines.tone])}>
                {lines.line}
              </span>
            )}
          </div>
        )}
      </div>
      {close && (
        <RowActionBar
          actions={[
            {
              icon: <XIcon />,
              id: "close",
              label: close.label,
              run: close.run,
            },
          ]}
          isHeld={isCloseShown}
        />
      )}
    </div>
  );
}

/**
 * Each built-in page's second line with no part of it open: the place or
 * view it starts at, how many bookmarks are saved and extensions
 * installed, and the version running under Help. A count still
 * loading says nothing rather than none.
 */
function usePageStartLines(): Record<ScreenName, string> {
  const bookmarks = useAtomValue(bookmarksAtom);
  const extensions = useQuery(
    rpcClient.browserExtensions.live.list.experimental_liveOptions(),
  ).data;
  const scheduled = useQuery({
    ...chatListOptions(),
    select: (list) =>
      list.filter(
        ({ archived, schedule }) =>
          !archived && hasRunLeft(schedule, Date.now()),
      ).length,
  }).data;
  const version = useQuery(rpcClient.preferences.getAppVersion.queryOptions())
    .data?.version;
  const count = (n: number | undefined, what: string) =>
    n === undefined ? "" : n === 0 ? `None ${what}` : `${n} ${what}`;
  return {
    ...PAGE_START_LINES,
    bookmarks: count(bookmarks.length, "saved"),
    extensions: count(extensions?.length, "installed"),
    scheduled:
      scheduled === undefined
        ? ""
        : scheduled === 0
          ? "None scheduled"
          : `${scheduled} scheduled ${scheduled === 1 ? "chat" : "chats"}`,
    help: version === undefined ? "" : versionLabel(version),
  };
}

/**
 * What a tab says on its row's two lines: a chat or a task its state, a page its site,
 * a file the title it gives itself over the folders it is in, a built-in page its name over the
 * part open, a new tab the words typed in it (`row-lines.ts`). `well` is the
 * project whose well the row sits in, where a page of that project, which the
 * well already names, reads as New Tab.
 */
export function useRowLines(
  tab: WindowTab,
  chatTitles: Map<ChatId, string>,
  well?: string,
): RowLines {
  const { chats, drafts } = useRowSources();
  const appsBySlug = useAppsBySlug();
  const taskTitles = useTaskTitles();
  const load = usePageLoad(tab);
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const volumes = places.data?.volumes;
  const startLines = usePageStartLines();
  const fileTitles = useFileTabTitles([
    tab.kind === "page" ? undefined : tab.href,
  ]);
  const named = tab.kind === "page" ? undefined : tasksOfHref(tab.href);
  const tasks = useTasksOf(
    named?.chat === undefined ? [] : [{ chat: named.chat, id: named.task }],
  );
  const projects = useProjectsById();
  const iCloudApps = useKnownICloudApps();
  const names = {
    appsBySlug,
    chatTitles,
    ...(fileTitles ? { fileTitles } : {}),
    projects,
    taskTitles,
    iCloudApps,
    ...(volumes ? { volumes } : {}),
  };
  const place =
    tab.kind === "page"
      ? hostPathOfFileUrl(tab.url)
      : placePathOf(screenIdentity(tab.href, names).location);
  // The row asks which app an iCloud container it shows is, so its lines and
  // the tab's title name it as the bar does, before the tab is ever up.
  useICloudApp(place ?? "");
  const title = tabTitle(tab, names);
  if (tab.kind === "page") {
    return place === undefined
      ? pageLines(title, tab.url, load)
      : placeLines(title, foldersOf(place, names));
  }
  const { location } = screenIdentity(tab.href, names);
  switch (location.kind) {
    case "chat": {
      const id = chatOfTab(tab);
      const chat = chats.find((each) => each.id === id);
      const lines = chatRowLines(chat, location.title);
      return chat
        ? lines
        : {
            ...lines,
            ...keptSidebar().chats.find((each) => each.id === id)?.second,
          };
    }
    case "newChat": {
      const id = draftOfTab(tab);
      const draft = drafts.find((each) => each.id === id);
      return newTabLines(
        draft && draftName(draft),
        isPageOfWell(tab, well) ? undefined : title,
      );
    }
    case "file":
    case "folder": {
      return placeLines(title, foldersOf(location.path, names));
    }
    case "builtin": {
      return quiet(title, location.part ?? startLines[location.screen]);
    }
    case "chats": {
      return quiet(title, "All");
    }
    case "debug": {
      return quiet(title, location.address);
    }
    case "missing": {
      return quiet(title, location.address);
    }
    case "app": {
      return quiet(title, siteOf(location.site) || "App");
    }
    case "apps": {
      // A part of Apps is titled for what it lists, over the page it is in.
      return quiet(
        title,
        location.part === undefined ? startLines.apps : "Apps",
      );
    }
    case "context": {
      return quiet(title, location.chat.title);
    }
    case "task": {
      return taskLines(
        named && tasks.get(named.task),
        location.title,
        location.chat?.title ?? "Task",
      );
    }
    case "newTab":
    case "page": {
      return title === "New Tab" ? newTabLines(undefined) : quiet(title, "");
    }
  }
}

/** The file or folder a location is, where it is one. */
function placePathOf(location: TabLocation) {
  return location.kind === "file" || location.kind === "folder"
    ? location.path
    : undefined;
}

/**
 * The folders a file or folder is in, named as the address field names them
 * and outermost first, or the computer for one at the top.
 */
function foldersOf(
  path: string,
  { iCloudApps, volumes }: Pick<ScreenNames, "iCloudApps" | "volumes">,
): string[] {
  const folders = locationCrumbs(
    { kind: "folder", path },
    {
      home: window.api.homeDir,
      ...(iCloudApps ? { iCloudApps } : {}),
      ...(volumes ? { volumes } : {}),
    },
  )
    .slice(0, -1)
    .map((crumb) => crumb.label);
  return folders.length > 0 ? folders : [osConventions().computer];
}

/**
 * How a page tab's last load stands: loading while its guest loads, failed
 * once its main frame could not be reached, until the next load starts. A
 * page with no guest yet is neither. A picture's sources answer for it.
 */
function usePageLoad(tab: WindowTab): PageLoad | undefined {
  const given = useRowSources().pageLoads?.get(tab.id);
  const targetId =
    tab.kind === "page" ? parseBrowserTargetId(visitIdOf(tab)) : null;
  const guest = useGuest(given === undefined ? targetId : null);
  const [state, setState] = useState<{
    load: PageLoad | undefined;
    target: string;
  }>();
  useEffect(() => {
    if (!guest) {
      return;
    }
    const target = guest.targetId;
    const set = (load: PageLoad | undefined) => {
      setState({ load, target });
    };
    set(guest.isLoading() ? "loading" : undefined);
    let failed: PageLoad | undefined;
    // A page a form made fails to load from the cache alone (ERR_CACHE_MISS).
    const failedAs = (errorCode: number): PageLoad =>
      errorCode === -400 ? "resend" : "failed";
    const stops = [
      guest.on("did-start-loading", () => {
        failed = undefined;
        set("loading");
      }),
      guest.on("did-stop-loading", () => {
        set(failed);
      }),
      guest.on("did-fail-load", (detail) => {
        // A sub-frame's failure, or a load cut short by the next (-3), is
        // no failure of the page's.
        if (detail.isMainFrame && detail.errorCode !== -3) {
          failed = failedAs(detail.errorCode);
          set(failed);
        }
      }),
    ];
    // A first load can end before these listen: how the last one ended is
    // read once, for the page the guest still shows.
    void safe(rpcClient.browser.lastLoad.call({ targetId: target })).then(
      ({ data: last }) => {
        if (
          last?.errorCode !== undefined &&
          last.url === guest.url() &&
          !guest.isLoading()
        ) {
          failed = failedAs(last.errorCode);
          set(failed);
        }
      },
    );
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [guest]);
  if (given !== undefined) {
    return given;
  }
  return state?.target === targetId ? state.load : undefined;
}

/**
 * A tab's own mark, as its tab in a strip wears it: a page's favicon, a
 * chat's mark with its state (`ChatMark`), else its kind's.
 */
export function TabMark({
  appsBySlug,
  chatTitles,
  tab,
}: {
  appsBySlug: ReturnType<typeof useAppsBySlug>;
  chatTitles: Map<ChatId, string>;
  tab: WindowTab;
}) {
  const [chatUp] = useChatsUpIn(tab.group ?? "");
  const { chats } = useRowSources();
  const chat = chatOfTab(tab);
  const capture = usePageCaptures().find(
    ({ sharing, targetId, using }) =>
      (using.audio || using.video || sharing !== null) &&
      tab.kind === "page" &&
      targetId === parseBrowserTargetId(visitIdOf(tab)),
  );
  if (capture) {
    return (
      <span className="grid size-3.5 shrink-0 place-items-center">
        <CaptureTabIcon
          paused={capture.paused}
          sharing={capture.sharing}
          using={capture.using}
        />
      </span>
    );
  }
  if (tab.kind === "page") {
    return (
      <PageFavicon
        className="size-3.5 shrink-0"
        favicon={tab.favicon}
        hasTooltip={false}
        url={tab.url ?? tab.openedUrl ?? ""}
      />
    );
  }
  if (chat !== undefined) {
    return <ChatMark chat={chats.find((each) => each.id === chat)} />;
  }
  // Every mark is capped at the slot's 14px, so a larger one (a 16px version
  // badge) never spills into the count beside it.
  return (
    <span className="grid size-3.5 shrink-0 place-items-center *:max-h-3.5 *:max-w-3.5 [&_svg]:size-3.5">
      <ScreenMark
        appsBySlug={appsBySlug}
        chatId={chatUp}
        chatTitles={chatTitles}
        href={tab.href}
      />
    </span>
  );
}

/** Whether a tab is the page of the project whose well its row sits in. */
export function isPageOfWell(
  tab: WindowTab,
  well: string | undefined,
): boolean {
  return well !== undefined && projectPageOf(tab) === well;
}
