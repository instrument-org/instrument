import { CardVersionContext } from "@/client/components/card-version";
import { ComposerDraftContext } from "@/client/components/composer-draft-context";
import { CountedMark } from "@/client/components/counted-mark";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { type FileMenuExtras } from "@/client/components/file-actions-menu";
import {
  FolderRowCard,
  IsListRowContext,
  PresentFileCard,
  UnreachableFileRowCard,
} from "@/client/components/file-preview-card";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { MiddleOrOptionClickOpens } from "@/client/components/middle-or-option-click-opens";
import { TOOLBAR_CONTROL_CLASSNAME } from "@/client/components/toolbar-control";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import { dayOfYear } from "@/client/lib/date-words";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownName } from "@instrument-org/shared";
import { type ChatId, isFolderPath } from "@instrument-org/workspace/client";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useQuery } from "@tanstack/react-query";
import { group } from "radashi";
import { useState } from "react";

import { useGroupTab } from "./group-tab";
import { jumpToReply } from "./reply-jumps";
import { useMinuteClock } from "./use-minute-clock";

/**
 * How many kinds of file the head shows an icon for at each of its widths, the
 * widest first, and what shows only at that width: the count of the rest.
 */
const HEAD_WIDTHS = [
  { kinds: 5, only: "@max-xl/head:hidden" },
  { kinds: 3, only: "hidden @md/head:@max-xl/head:inline" },
  { kinds: 1, only: "@md/head:hidden" },
];

/** Hides the icon at a place in the row at the widths with no room for it. */
function hiddenWhenNarrow(index: number) {
  return index >= 3
    ? "@max-xl/head:hidden"
    : index >= 1
      ? "@max-md/head:hidden"
      : undefined;
}

/** With more files than this, the list has a search. */
const SEARCHED_FROM = 10;

type FilesAnswer =
  Awaited<
    ReturnType<typeof rpcClient.workspace.chats.live.files.call>
  > extends AsyncIterable<infer Files>
    ? Files
    : never;
type ChatFile = FilesAnswer["made"][number] & { isSent: boolean };

/**
 * The files of the chat, after its title: an icon for each kind with how many
 * there are, as the chat's row has them. Pressing it lists them as the cards
 * their replies have. A chat with one file shows its name, and pressing that
 * opens the file. A chat with none shows nothing.
 */
export function ChatFilesButton({ chatId }: { chatId: ChatId }) {
  const { data } = useQuery(
    rpcClient.workspace.chats.live.files.experimental_liveOptions({
      input: { chatId },
    }),
  );
  const files = [
    ...(data?.made ?? []).map((file) => ({ ...file, isSent: false })),
    ...(data?.sent ?? []).map((file) => ({ ...file, isSent: true })),
  ];
  const [only] = files;
  if (only === undefined) {
    return null;
  }
  return files.length === 1 && only.isHere ? (
    <OnlyFile chatId={chatId} file={only} />
  ) : (
    <FilesByKind chatId={chatId} files={files} />
  );
}

function OnlyFile({ chatId, file }: { chatId: ChatId; file: ChatFile }) {
  const { onAuxClick, onClick, onContextMenu } = useGesturesFor()({
    chatId,
    kind: "path",
    path: file.path,
  });
  const name = shownName(file.path);
  return (
    <button
      aria-label={`Open ${name}`}
      className={cn(
        TOOLBAR_CONTROL_CLASSNAME,
        "ml-1 flex h-7 min-w-0 shrink cursor-default items-center gap-1.5 px-1.5 text-[13px]",
      )}
      onAuxClick={onAuxClick}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={name}
      type="button"
    >
      <KindIcon path={file.path} />
      <span className="max-w-52 min-w-0 truncate @max-xl/head:hidden">
        {name}
      </span>
    </button>
  );
}

function FilesByKind({
  chatId,
  files,
}: {
  chatId: ChatId;
  /** Those the chat made first, then those it was sent, as its row has them. */
  files: ChatFile[];
}) {
  const [isOpen, setIsOpen] = useState(false);
  const kinds = Object.values(
    group(files, (file) => kindOf(file.path)),
  ).flatMap((alike) => (alike?.[0] ? [{ alike, path: alike[0].path }] : []));
  const foldedAfter = (shown: number) =>
    kinds.slice(shown).reduce((sum, { alike }) => sum + alike.length, 0);
  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <button
          aria-label={files.length === 1 ? "1 file" : `${files.length} files`}
          className={cn(
            TOOLBAR_CONTROL_CLASSNAME,
            "ml-1 flex h-7 cursor-default items-center gap-1 px-1.5 text-[11px] font-medium tabular-nums",
          )}
          type="button"
        >
          {kinds
            .slice(0, HEAD_WIDTHS[0]?.kinds)
            .map(({ alike, path }, index) => (
              <span
                className={cn("flex", hiddenWhenNarrow(index))}
                key={kindOf(path)}
              >
                <CountedMark count={alike.length}>
                  <KindIcon path={path} />
                </CountedMark>
              </span>
            ))}
          {HEAD_WIDTHS.map(({ kinds: shown, only }) =>
            foldedAfter(shown) > 0 ? (
              <span className={only} key={shown}>
                +{foldedAfter(shown)}
              </span>
            ) : null,
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-85 flex-col overflow-hidden p-0"
        maxHeight="36rem"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <ComposerDraftContext value={{ chatId, scope: "chat" }}>
          <FilesList
            chatId={chatId}
            files={files}
            onLeave={() => {
              setIsOpen(false);
            }}
          />
        </ComposerDraftContext>
      </PopoverContent>
    </Popover>
  );
}

function FilesList({
  chatId,
  files,
  onLeave,
}: {
  chatId: ChatId;
  files: ChatFile[];
  /** After a press that goes somewhere, so the list closes. */
  onLeave: () => void;
}) {
  const now = useMinuteClock();
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  const days = Object.entries(
    group(
      files
        .filter((file) => shownName(file.path).toLowerCase().includes(words))
        .toSorted((a, b) => b.at - a.at),
      (file) => dayWords(new Date(file.at), now),
    ),
  );
  return (
    <>
      {files.length > SEARCHED_FROM && (
        <label className="mx-1.5 mt-1.5 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-foreground/5 px-2.5 text-sm">
          <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-label="Search files"
            autoFocus
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            placeholder="Search files"
            value={search}
          />
        </label>
      )}
      <div className="flex min-h-0 flex-col gap-1 overflow-y-auto scroll-fade-y p-1.5">
        {days.map(([day, onDay]) => (
          <section className="flex flex-col" key={day}>
            <h3 className="px-1.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
              {day}
            </h3>
            <IsListRowContext value>
              {onDay?.map((file) => (
                <ListedFile
                  chatId={chatId}
                  file={file}
                  key={file.path}
                  onLeave={onLeave}
                />
              ))}
            </IsListRowContext>
          </section>
        ))}
        {days.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nothing matches
          </p>
        )}
      </div>
    </>
  );
}

/** One file as the card a reply has for it, whose menu can also scroll the conversation to it. */
function ListedFile({
  chatId,
  file,
  onLeave,
}: {
  chatId: ChatId;
  file: ChatFile;
  onLeave: () => void;
}) {
  const tabId = useGroupTab()?.id;
  const target = { chatId, kind: "path" as const, path: file.path };
  const { primary } = useGesturesFor()(target);
  const { hostPath } = file;
  if (!file.isHere || hostPath === null) {
    return (
      <UnreachableFileRowCard
        label={
          file.computer === undefined
            ? "Moved or deleted"
            : `On ${file.computer}`
        }
        path={file.path}
      />
    );
  }
  const open = () => {
    primary?.run();
    onLeave();
  };
  const menuExtras: FileMenuExtras = {
    onLeave,
    ...(tabId !== undefined && {
      onShowInChat: () => {
        jumpToReply(tabId, file);
      },
    }),
  };
  return (
    <MiddleOrOptionClickOpens target={target}>
      {isFolderPath(file.path) ? (
        <FolderRowCard
          hostPath={hostPath}
          onClick={open}
          onLeave={onLeave}
          path={file.path}
        />
      ) : (
        <CardVersionContext
          value={
            file.version === undefined ? undefined : { number: file.version }
          }
        >
          <PresentFileCard
            detail={file.isSent ? "From you" : undefined}
            file={{
              chatFile: { chatId, filePath: file.path },
              filename: shownName(file.path),
              hostPath,
              url: getComputerFileUrl({ hostPath, version: file.at }),
            }}
            menuExtras={menuExtras}
            onClick={open}
          />
        </CardVersionContext>
      )}
    </MiddleOrOptionClickOpens>
  );
}

function KindIcon({ path }: { path: string }) {
  return isFolderPath(path) ? (
    <SystemFolderIcon className="size-4 shrink-0" />
  ) : (
    <FileTypeIcon className="size-4 shrink-0" fileName={shownName(path)} />
  );
}

function kindOf(path: string) {
  return isFolderPath(path) ? "folder" : extensionOf(shownName(path));
}

function dayWords(at: Date, now: Date) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return at.toDateString() === now.toDateString()
    ? "Today"
    : at.toDateString() === yesterday.toDateString()
      ? "Yesterday"
      : dayOfYear(at, now);
}
