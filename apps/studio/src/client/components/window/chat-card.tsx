import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { ChatFileMenuItems } from "@/client/components/chat-file-menu";
import { CountedMark } from "@/client/components/counted-mark";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { Favicon } from "@/client/components/favicon";
import { FolderMenu } from "@/client/components/file-preview-card";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import { useScrollingBack } from "@/client/components/ui/message-scroller";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import {
  getComputerFileUrl,
  getComputerThumbnailUrl,
} from "@/client/lib/computer-file-url";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownName } from "@instrument-org/shared";
import { type ChatId, isFolderPath } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/CaretUp";
import { FileIcon } from "@phosphor-icons/react/File";
import { FilesIcon } from "@phosphor-icons/react/Files";
import { LinkSimpleIcon } from "@phosphor-icons/react/LinkSimple";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { group } from "radashi";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { AppIcon } from "./app-icon";
import { useAppsBySlug } from "./apps-by-slug";
import { type CardNews, useCardNews } from "./chat-card-news";
import {
  cardAppsOf,
  cardCounts,
  type CardFile,
  cardFilesOf,
  type CardLink,
  type CardPart,
  cardLinksOf,
  cardPartsOf,
  type CardPlace,
  cardWebsitesOf,
  documentCount,
  isPicture,
  listedFirst,
  partsOpenAtFirst,
  rowsOfList,
} from "./chat-card-parts";
import { chatListOptions } from "./chat-list-query";
import { FilePicture } from "./file-picture";
import { useGroupTab } from "./group-tab";
import { jumpToReply } from "./reply-jumps";

/** Whether the card is open beside every chat with room for it, until the person folds it. */
const isOpenAtom = atomWithStorage("chat-card-open", false, undefined, {
  getOnInit: true,
});

/** With fewer files than this, a chat has no card: its reply shows its one file. */
const CARD_FROM = 2;

const CARD_WIDTH = 264;
/** The card with 12px at the pane's edge and 8px before the conversation. */
const CARD_TAKES = CARD_WIDTH + 20;
/** The narrowest conversation the card stays beside; under it, the card opens over the conversation. */
const CONVERSATION_LEAST = 540;
/** `max-w-3xl`, the conversation's column. */
const COLUMN_WIDTH = 768;

/** What the conversation and the reply box give up at their right for the card beside them: nothing where the margin fits it. */
export const CARD_ROOM: CSSProperties = {
  paddingRight: `min(${CARD_TAKES}px, max(0px, ${COLUMN_WIDTH + 2 * CARD_TAKES}px - 100cqi))`,
};

/** How wide a table in the conversation can grow with the card beside it. */
export const CARD_TABLE_ROOM: CSSProperties & Record<`--${string}`, string> = {
  "--transcript-room": `min(100cqi, max(${COLUMN_WIDTH}px, 100cqi - ${2 * CARD_TAKES}px))`,
};

const EDGE =
  "shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_9%,transparent),0_1px_3px_rgb(0_0_0/0.05)]";

const ROW =
  "flex h-6.5 w-full shrink-0 cursor-default items-center gap-2 rounded-lg px-2 text-left text-[13px] text-foreground/85 hover:bg-foreground/6 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden";
/** A file of a folder, under the folder's name. */
const ROW_INSIDE = "pl-8";
/** A name that fades where it runs out of room. */
const NAME =
  "min-w-0 flex-1 overflow-hidden mask-r-from-[calc(100%-1.5rem)] whitespace-nowrap";

function useCardContents(chatId: ChatId) {
  const { data } = useQuery(
    rpcClient.workspace.chats.live.files.experimental_liveOptions({
      input: { chatId },
    }),
  );
  const { data: holds } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((chat) => chat.id === chatId)?.holds,
  });
  const appsBySlug = useAppsBySlug();
  const linked = data?.links ?? [];
  const usedApps = holds?.apps ?? [];
  const sites = holds?.sites ?? [];
  const links = cardLinksOf({
    apps: usedApps,
    appsBySlug,
    links: linked,
    sites,
  });
  const websites = cardWebsitesOf({ appsBySlug, links, sites });
  return {
    apps: cardAppsOf({ apps: usedApps, appsBySlug, links, websites }),
    files: cardFilesOf(data),
    isLoaded: data !== undefined,
    linked,
    links,
    websites,
  };
}

/**
 * The files, links, websites and apps of a chat, at the top right of its conversation.
 * Folded, it is how many files and links, and for a few seconds what a reply just added.
 * Open, it lists them: beside the conversation, which makes room, and over it
 * where the pane is too narrow for both. Folded, it is out of the way while the
 * reader scrolls back up. Positioned in the conversation's pane.
 */
export function ChatCard({
  chatId,
  onBesideChange,
}: {
  chatId: ChatId;
  /** Told as the open card comes to be beside the conversation, and as it no longer is. */
  onBesideChange: (isBeside: boolean) => void;
}) {
  const { apps, files, isLoaded, linked, links, websites } =
    useCardContents(chatId);
  const news = useCardNews({ files, isLoaded, linked, links });
  const [isOpenBeside, setOpenBeside] = useAtom(isOpenAtom);
  const [isOpenOver, setOpenOver] = useState(false);
  const { isRoomy, ref: paneRef } = useIsRoomy();
  const cardRef = useRef<HTMLElement>(null);
  const hasCard = files.length >= CARD_FROM;
  const isBeside = hasCard && isRoomy && isOpenBeside;
  const isOver = hasCard && !isRoomy && isOpenOver;
  const isOpen = isBeside || isOver;
  const { forget, isScrollingBack } = useScrollingBack();
  const isAway = isScrollingBack && !isOpen;

  // Folded above the end, it stays where the person just folded it until they
  // next scroll up.
  useLayoutEffect(() => {
    if (!isOpen) {
      forget();
    }
  }, [forget, isOpen]);

  const tellBeside = useEffectEvent(onBesideChange);
  useEffect(() => {
    tellBeside(isBeside);
    return () => {
      tellBeside(false);
    };
  }, [isBeside]);

  // Over the conversation it goes as a popover does, on a press outside it.
  useEffect(() => {
    if (!isOver) {
      return undefined;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        !cardRef.current?.contains(event.target) &&
        // A menu of the card's own rows.
        !event.target.closest('[role="menu"]')
      ) {
        setOpenOver(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [isOver]);

  const counts = cardCounts(files, links, websites, apps);
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-0"
        ref={paneRef}
      />
      {hasCard && (
        <section
          aria-label="Chat files"
          className={cn(
            "absolute top-1.5 right-3 z-20 flex max-h-[min(60%,32rem)] flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground",
            isOver ? "shadow-float-md" : EDGE,
            "transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none",
            // The Tab key still reaches it, and brings it back.
            isAway &&
              "pointer-events-none -translate-y-2 opacity-0 has-focus-visible:pointer-events-auto has-focus-visible:translate-y-0 has-focus-visible:opacity-100",
          )}
          data-chat-card={isOpen ? "open" : "folded"}
          {...{ [FOLLOWS_SLIDE]: "end" }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && isOver) {
              event.stopPropagation();
              setOpenOver(false);
            }
          }}
          ref={cardRef}
          style={
            isOpen
              ? { width: CARD_WIDTH }
              : // Room for a long name, and still inside the narrowest chat.
                { maxWidth: "min(20rem, calc(100% - 1.5rem))" }
          }
        >
          <ToolbarTooltip label={isOpen ? "Close" : counts}>
            <button
              aria-expanded={isOpen}
              aria-label={counts}
              className="flex h-8 shrink-0 cursor-default items-center rounded-xl px-3 text-left text-[13px] font-medium whitespace-nowrap text-foreground/75 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
              onClick={() => {
                if (isRoomy) {
                  setOpenBeside(!isOpen);
                } else {
                  setOpenOver(!isOpen);
                }
              }}
              type="button"
            >
              {isOpen ? (
                <>
                  <FilesIcon className="mr-1.5 size-3.5 shrink-0 text-muted-foreground" />
                  {/* Each list below has its own title, and all four counts are wider than the card. */}
                  <span className="truncate">{cardCounts(files, links)}</span>
                  <CaretUpIcon className="ml-auto size-3 shrink-0 text-muted-foreground" />
                </>
              ) : (
                <>
                  <FoldedLine
                    documents={documentCount(files)}
                    links={links.length}
                    news={news}
                  />
                  <CaretDownIcon className="ml-1.5 size-3 shrink-0 text-muted-foreground" />
                </>
              )}
            </button>
          </ToolbarTooltip>
          {isOpen && (
            <div className="flex min-h-0 scrollbar-thin flex-col overflow-y-auto scroll-fade-y px-2 pb-2">
              <CardLists
                apps={apps}
                chatId={chatId}
                files={files}
                links={links}
                onLeave={() => {
                  setOpenOver(false);
                }}
                websites={websites}
              />
            </div>
          )}
        </section>
      )}
      <span aria-live="polite" className="sr-only">
        {hasCard && !isOpen ? news?.words : undefined}
      </span>
    </>
  );
}

/** Whether the pane has room for the open card beside the conversation, by the width of what `ref` is on. */
function useIsRoomy() {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [isRoomy, setRoomy] = useState(false);
  useEffect(() => {
    if (!element) {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      // A tab put away has no width, and keeps what it had.
      if (width > 0) {
        setRoomy(width >= CONVERSATION_LEAST + CARD_TAKES);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return { isRoomy, ref };
}

/** The folded card's counts, which what a reply just added opens over and closes back to. */
function FoldedLine({
  documents,
  links,
  news,
}: {
  documents: number;
  links: number;
  news: CardNews | undefined;
}) {
  // What it said last stays in it while it closes.
  const [said, setSaid] = useState(news);
  if (news && news !== said) {
    setSaid(news);
  }
  return (
    <>
      <Widening isShown={news !== undefined}>
        {said && (
          <span className="flex min-w-0 items-center gap-1.5">
            {said.file ? (
              <KindIcon path={said.file.path} />
            ) : said.link ? (
              <PlaceIcon place={said.link.place} />
            ) : (
              <FilesIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{said.words}</span>
          </span>
        )}
      </Widening>
      <Widening isShown={news === undefined}>
        <span className="flex items-center gap-1 tabular-nums">
          <FilesIcon className="size-3.5 shrink-0 text-muted-foreground" />
          {documents}
          {links > 0 && (
            <>
              <LinkSimpleIcon className="ml-1.5 size-3.5 shrink-0 text-muted-foreground" />
              {links}
            </>
          )}
        </span>
      </Widening>
    </>
  );
}

/** Opens from no width to its content's and back. */
function Widening({
  children,
  isShown,
}: {
  children: ReactNode;
  isShown: boolean;
}) {
  return (
    <span
      className={cn(
        "grid min-w-0 transition-[grid-template-columns,opacity] duration-300 ease-out motion-reduce:transition-none",
        isShown ? "grid-cols-[1fr] opacity-100" : "grid-cols-[0fr] opacity-0",
      )}
    >
      <span className="min-w-0 overflow-hidden">{children}</span>
    </span>
  );
}

/** The files, the pages the replies linked to, then the other websites the work reached and apps it used. */
function CardLists({
  apps,
  chatId,
  files,
  links,
  onLeave,
  websites,
}: {
  apps: CardPlace[];
  chatId: ChatId;
  files: CardFile[];
  links: CardLink[];
  /** Folds the card where it is over the conversation, as a row in it goes somewhere. */
  onLeave: () => void;
  websites: CardPlace[];
}) {
  const parts = cardPartsOf(files);
  const open = partsOpenAtFirst(
    parts,
    rowsOfList(links.length) +
      rowsOfList(websites.length) +
      rowsOfList(apps.length),
  );
  // The parts the person turned from how they started.
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set<string>());
  return (
    <>
      <List
        title={
          links.length + websites.length + apps.length > 0 ? "Files" : undefined
        }
      >
        {parts.map((part) => (
          <Part
            chatId={chatId}
            isOpen={open.has(part.id) !== turned.has(part.id)}
            key={part.id}
            onLeave={onLeave}
            onTurn={() => {
              const next = new Set(turned);
              if (!next.delete(part.id)) {
                next.add(part.id);
              }
              setTurned(next);
            }}
            part={part}
          />
        ))}
      </List>
      <LongList title="Links">
        {links.map((link) => (
          <LinkRow key={link.url} link={link} onLeave={onLeave} />
        ))}
      </LongList>
      <LongList title="Websites">
        {websites.map((place) => (
          <PlaceRow key={place.name} place={place} />
        ))}
      </LongList>
      <LongList title="Apps">
        {apps.map((place) => (
          <PlaceRow key={place.name} place={place} />
        ))}
      </LongList>
    </>
  );
}

/** A website or app by name, which opens nothing. */
function PlaceRow({ place }: { place: CardPlace }) {
  return (
    <div className="flex h-6.5 shrink-0 items-center gap-2 px-2 text-[13px] text-foreground/70">
      <PlaceIcon place={place} />
      <span className={NAME}>{place.name}</span>
    </div>
  );
}

function List({
  children,
  title,
}: {
  children: ReactNode;
  title: string | undefined;
}) {
  const titleId = useId();
  return (
    <div
      aria-labelledby={title && titleId}
      className="flex shrink-0 flex-col not-first:mt-2.5"
      role="group"
    >
      {title && (
        <div
          className="px-2 pt-0.5 pb-1 text-xs text-muted-foreground"
          id={titleId}
        >
          {title}
        </div>
      )}
      {children}
    </div>
  );
}

/** A list that starts with its first few rows, and shows the rest in place on a press. */
function LongList({
  children,
  title,
}: {
  children: ReactNode[];
  title: string;
}) {
  const [isAll, setAll] = useState(false);
  const first = listedFirst(children.length);
  if (children.length === 0) {
    return null;
  }
  return (
    <List title={title}>
      {isAll ? children : children.slice(0, first)}
      {first < children.length && (
        <button
          className={cn(ROW, ROW_INSIDE, "text-muted-foreground")}
          onClick={() => {
            setAll(!isAll);
          }}
          type="button"
        >
          {isAll ? "Show fewer" : `Show ${children.length - first} more`}
        </button>
      )}
    </List>
  );
}

function Part({
  chatId,
  isOpen,
  onLeave,
  onTurn,
  part,
}: {
  chatId: ChatId;
  isOpen: boolean;
  onLeave: () => void;
  onTurn: () => void;
  part: CardPart;
}) {
  if (part.kind === "files" && !part.isNamed) {
    return <Files chatId={chatId} files={part.files} onLeave={onLeave} />;
  }
  const heading = <PartHeading isOpen={isOpen} onClick={onTurn} part={part} />;
  return (
    <div className="flex shrink-0 flex-col">
      {part.kind === "folder" ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{heading}</ContextMenuTrigger>
          <FolderMenu hostPath={part.hostPath} onLeave={onLeave} />
        </ContextMenu>
      ) : (
        heading
      )}
      {isOpen && (
        <Files chatId={chatId} files={part.files} isInside onLeave={onLeave} />
      )}
    </div>
  );
}

/** A part's name, which opens and closes it; closed, it shows a count of each kind of file in it. */
function PartHeading({
  isOpen,
  part,
  ...props
}: Omit<ComponentProps<"button">, "part"> & {
  isOpen: boolean;
  part: CardPart;
}) {
  return (
    <button
      aria-expanded={isOpen}
      {...props}
      className={cn(ROW, "font-medium text-foreground")}
      type="button"
    >
      {part.kind === "folder" ? (
        <SystemFolderIcon className="size-4 shrink-0" />
      ) : (
        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 truncate">
        {part.kind === "folder" ? shownName(part.path) : "Other files"}
      </span>
      {!isOpen && <KindCounts files={part.files} />}
    </button>
  );
}

/** The most kinds of file a closed part has a mark for. */
const KINDS_SHOWN = 5;

function KindCounts({ files }: { files: CardFile[] }) {
  const kinds = Object.values(
    group(files, (file) =>
      isFolderPath(file.path) ? "folder" : extensionOf(shownName(file.path)),
    ),
  ).flatMap((alike) =>
    alike?.[0] ? [{ count: alike.length, path: alike[0].path }] : [],
  );
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 pl-1">
      {kinds.slice(0, KINDS_SHOWN).map(({ count, path }) => (
        <CountedMark count={count} key={path}>
          <KindIcon path={path} />
        </CountedMark>
      ))}
    </span>
  );
}

/** Files by name, then two or more pictures as pictures, in one line that scrolls. */
function Files({
  chatId,
  files,
  isInside = false,
  onLeave,
}: {
  chatId: ChatId;
  files: CardFile[];
  isInside?: boolean;
  onLeave: () => void;
}) {
  const pictures = files.filter(isPicture);
  const areInLine = pictures.length > 1;
  const named = areInLine ? files.filter((file) => !isPicture(file)) : files;
  return (
    <>
      {named.map((file) => (
        <FileButton
          chatId={chatId}
          className={cn(ROW, isInside && ROW_INSIDE)}
          file={file}
          key={file.path}
          onLeave={onLeave}
        >
          <span className="grid size-4 shrink-0 place-items-center">
            {file.isHere &&
            file.hostPath !== null &&
            !isFolderPath(file.path) ? (
              <FilePicture
                hostPath={file.hostPath}
                name={shownName(file.path)}
              />
            ) : (
              <KindIcon path={file.path} />
            )}
          </span>
          <span className={NAME}>{shownName(file.path)}</span>
        </FileButton>
      ))}
      {areInLine && (
        <div
          className={cn(
            "flex shrink-0 scrollbar-none gap-1.5 overflow-x-auto scroll-fade-x py-1 pr-2",
            isInside ? ROW_INSIDE : "pl-2",
          )}
        >
          {pictures.map((file) => (
            <FileButton
              aria-label={shownName(file.path)}
              chatId={chatId}
              className="relative grid size-8 shrink-0 cursor-default place-items-center overflow-hidden rounded-md bg-foreground/5 after:absolute after:inset-0 after:rounded-md after:ring-1 after:ring-foreground/12 after:ring-inset hover:after:ring-foreground/40 focus-visible:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-ring"
              file={file}
              key={file.path}
              onLeave={onLeave}
            >
              <img
                alt=""
                className="size-full object-cover"
                loading="lazy"
                src={getComputerThumbnailUrl({
                  hostPath: file.hostPath ?? "",
                  size: 512,
                  theme: "light",
                  version: file.at,
                })}
              />
            </FileButton>
          ))}
        </div>
      )}
    </>
  );
}

/** One file, opened as every link to it is, with the menu its card in a reply has and Show in Chat. */
function FileButton({
  chatId,
  children,
  className,
  file,
  onLeave,
  ...props
}: ComponentProps<"button"> & {
  chatId: ChatId;
  file: CardFile;
  onLeave: () => void;
}) {
  const tabId = useGroupTab()?.id;
  const { onAuxClick, onClick } = useGesturesFor()({
    chatId,
    kind: "path",
    path: file.path,
  });
  const name = shownName(file.path);
  const { hostPath } = file;
  if (!file.isHere || hostPath === null) {
    return (
      <button
        {...props}
        className={cn(className, "opacity-50")}
        disabled
        title={`${name}, on ${file.computer ?? "another computer"}`}
        type="button"
      >
        {children}
      </button>
    );
  }
  const button = (
    <button
      {...props}
      className={className}
      onAuxClick={onAuxClick}
      onClick={(event) => {
        onClick(event);
        onLeave();
      }}
      title={name}
      type="button"
    >
      {children}
    </button>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{button}</ContextMenuTrigger>
      {isFolderPath(file.path) ? (
        <FolderMenu hostPath={hostPath} onLeave={onLeave} />
      ) : (
        <ContextMenuContent>
          <ChatFileMenuItems
            file={{
              chatFile: { chatId, filePath: file.path },
              filename: name,
              hostPath,
              url: getComputerFileUrl({ hostPath, version: file.at }),
            }}
            menuComponents={contextMenuComponents}
            onLeave={onLeave}
            onShowInChat={
              tabId === undefined
                ? undefined
                : () => {
                    jumpToReply(tabId, file);
                  }
            }
          />
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

function LinkRow({
  link: { name, place, url },
  onLeave,
}: {
  link: CardLink;
  onLeave: () => void;
}) {
  const { onAuxClick, onClick, onContextMenu } = useGesturesFor()({
    kind: "page",
    url,
  });
  return (
    <button
      className={ROW}
      onAuxClick={onAuxClick}
      onClick={(event) => {
        onClick(event);
        onLeave();
      }}
      onContextMenu={onContextMenu}
      title={name}
      type="button"
    >
      <PlaceIcon place={place} />
      <span className={NAME}>{name}</span>
    </button>
  );
}

function PlaceIcon({ place }: { place: CardPlace }) {
  const appsBySlug = useAppsBySlug();
  const app = place.app === undefined ? undefined : appsBySlug.get(place.app);
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center">
      {place.app === undefined ? (
        <Favicon
          className="size-4"
          hasTooltip={false}
          url={`https://${place.host}`}
        />
      ) : (
        <AppIcon
          icon={app?.icon}
          name={place.name}
          site={app?.site}
          size="sm"
        />
      )}
    </span>
  );
}

function KindIcon({ path }: { path: string }) {
  return isFolderPath(path) ? (
    <SystemFolderIcon className="size-4 shrink-0" />
  ) : (
    <FileTypeIcon className="size-4 shrink-0" fileName={shownName(path)} />
  );
}
