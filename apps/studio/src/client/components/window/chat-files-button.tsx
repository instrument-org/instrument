import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { TOOLBAR_OUTLINED_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { dayOfYear, timeOfDay } from "@/client/lib/date-words";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownName } from "@instrument-org/shared";
import { type ChatId, isFolderPath } from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useQuery } from "@tanstack/react-query";
import { unique } from "radashi";
import { useState } from "react";

import { FilePicture } from "./file-picture";
import { useGroupTab } from "./group-tab";
import { jumpToReply } from "./reply-jumps";
import { useMinuteClock } from "./use-minute-clock";

/** How many kinds of file the button shows an icon for. */
const MARKS_SHOWN = 3;

/** With more files than this, the list has a search. */
const SEARCHED_FROM = 10;

type ChatFiles =
  Awaited<
    ReturnType<typeof rpcClient.workspace.chats.live.files.call>
  > extends AsyncIterable<infer Files>
    ? Files
    : never;
type ChatFile = ChatFiles["made"][number];

/**
 * The files of the chat, at the end of its head: an icon for each kind of
 * file its replies handed over, with how many, the same icons its row in the
 * chat list has. Pressing it lists them, newest first, with the ones the
 * person sent under them. A chat whose replies handed over none has no
 * button.
 */
export function ChatFilesButton({ chatId }: { chatId: ChatId }) {
  const [isOpen, setIsOpen] = useState(false);
  const { data } = useQuery(
    rpcClient.workspace.chats.live.files.experimental_liveOptions({
      input: { chatId },
    }),
  );
  const made = data?.made ?? [];
  if (made.length === 0) {
    return null;
  }
  const marks = unique(
    made.map((file) => file.path),
    kindOf,
  ).slice(0, MARKS_SHOWN);
  const words = made.length === 1 ? "1 file" : `${made.length} files`;
  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <button
          aria-label={words}
          className={cn(
            TOOLBAR_OUTLINED_BUTTON_CLASSNAME,
            "cursor-default pr-2.5 pl-2 data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground",
          )}
          type="button"
        >
          <span className="flex items-center gap-0.5">
            {marks.map((path, index) => (
              <span
                className={cn("flex", index > 0 && "@max-xl/head:hidden")}
                key={path}
              >
                <KindIcon className="size-4" path={path} />
              </span>
            ))}
          </span>
          <span className="tabular-nums">
            {made.length}
            <span className="@max-xl/head:hidden">
              {made.length === 1 ? " file" : " files"}
            </span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-85 flex-col overflow-hidden p-1"
        maxHeight="32rem"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <ChatFilesList
          chatId={chatId}
          files={data ?? { made: [], sent: [] }}
          onLeave={() => {
            setIsOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function ChatFilesList({
  chatId,
  files,
  onLeave,
}: {
  chatId: ChatId;
  files: ChatFiles;
  /** After a press on a row, so the list goes away. */
  onLeave: () => void;
}) {
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  const matching = (list: ChatFile[]) =>
    words === ""
      ? list
      : list.filter((file) =>
          shownName(file.path).toLowerCase().includes(words),
        );
  const made = matching(files.made);
  const sent = matching(files.sent);
  const hasSearch = files.made.length + files.sent.length > SEARCHED_FROM;
  return (
    <>
      {hasSearch && (
        <label className="m-1 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-foreground/5 px-2.5 text-sm">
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
      <div className="flex min-h-0 flex-col overflow-y-auto scroll-fade-y">
        {made.length > 0 && <SectionName>From Instrument</SectionName>}
        {made.map((file) => (
          <FileRow
            chatId={chatId}
            file={file}
            key={file.path}
            onLeave={onLeave}
          />
        ))}
        {sent.length > 0 && <SectionName>From you</SectionName>}
        {sent.map((file) => (
          <FileRow
            chatId={chatId}
            file={file}
            key={file.path}
            onLeave={onLeave}
          />
        ))}
        {made.length + sent.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            Nothing matches
          </p>
        )}
      </div>
    </>
  );
}

function SectionName({ children }: { children: string }) {
  return (
    <p className="shrink-0 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
      {children}
    </p>
  );
}

/**
 * One file: pressing it opens it as its card in the reply does, and the chat
 * bubble at its end scrolls the conversation to the message that has it. One
 * that isn't on this computer opens nothing and says where it is.
 */
function FileRow({
  chatId,
  file,
  onLeave,
}: {
  chatId: ChatId;
  file: ChatFile;
  onLeave: () => void;
}) {
  const now = useMinuteClock();
  const tabId = useGroupTab()?.id;
  const gestures = useGesturesFor()({
    chatId,
    kind: "path",
    path: file.path,
  });
  const name = shownName(file.path);
  return (
    <div className="group/file relative flex shrink-0 items-center rounded-lg hover:bg-accent">
      <button
        className={cn(
          "flex min-w-0 flex-1 cursor-default items-center gap-2.5 rounded-lg py-1.5 pr-10 pl-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !file.isHere && "opacity-50",
        )}
        disabled={!file.isHere}
        onAuxClick={gestures.onAuxClick}
        onClick={(event) => {
          gestures.onClick(event);
          onLeave();
        }}
        onContextMenu={gestures.onContextMenu}
        type="button"
      >
        <span className="grid h-10 w-8 shrink-0 place-items-center overflow-hidden rounded-sm bg-card shadow-xs ring-1 ring-black/10">
          {isFolderPath(file.path) || !file.isHere || file.hostPath === null ? (
            <KindIcon className="size-4.5" path={file.path} />
          ) : (
            <FilePicture
              className="size-6"
              hostPath={file.hostPath}
              name={name}
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium" title={name}>
            {name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {standingOf(file, now)}
          </span>
        </span>
      </button>
      {tabId !== undefined && (
        <button
          aria-label="Show in chat"
          className="absolute right-1.5 grid size-7 place-items-center rounded-md text-muted-foreground opacity-0 group-hover/file:opacity-100 hover:bg-foreground/8 hover:text-foreground focus-visible:opacity-100"
          onClick={() => {
            onLeave();
            jumpToReply(tabId, file);
          }}
          title="Show in chat"
          type="button"
        >
          <ChatCircleIcon className="size-4" />
        </button>
      )}
    </div>
  );
}

function KindIcon({ className, path }: { className: string; path: string }) {
  return isFolderPath(path) ? (
    <SystemFolderIcon className={className} />
  ) : (
    <FileTypeIcon className={className} fileName={shownName(path)} />
  );
}

function kindOf(path: string) {
  return isFolderPath(path) ? "folder" : extensionOf(shownName(path));
}

/** The line under a file's name: where it is when it isn't here, else its version and when it came. */
function standingOf(file: ChatFile, now: Date): string {
  if (!file.isHere) {
    return file.computer === undefined
      ? "Moved or deleted"
      : `On ${file.computer}`;
  }
  const at = new Date(file.at);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const when =
    at.toDateString() === now.toDateString()
      ? timeOfDay(at)
      : at.toDateString() === yesterday.toDateString()
        ? `Yesterday ${timeOfDay(at)}`
        : dayOfYear(at, now);
  return file.version === undefined
    ? when
    : `Version ${String(file.version)} · ${when}`;
}
