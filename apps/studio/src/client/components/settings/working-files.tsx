import { ORPCError } from "@orpc/client";
import { dayOfYear } from "@/client/lib/date-words";
import { displayLocale } from "@/client/lib/display-locale";
import type { ToastLine } from "@/client/lib/toast-list";
import { aboutChat, moreWords } from "@/client/components/toast-leads";
import { SelectionBar } from "@/client/components/selection-bar";
import {
  SettingsCard,
  SettingsListRow,
  SettingsPageFoot,
  SettingsSearch,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { Button } from "@/client/components/ui/button";
import { useMinuteClock } from "@/client/components/window/use-minute-clock";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { dropdownMenuComponents } from "@/client/components/ui/menu-components";
import { toastWithUndo } from "@/client/components/window/undo-offers";
import { LinkRowItems } from "@/client/components/window/place-items";
import { useCheckboxRange } from "@/client/hooks/use-checkbox-range";
import {
  type OpenDestination,
  useOpenGestures,
  useShowOpenMenu,
} from "@/client/hooks/use-open-target";
import { keepListening } from "@/client/lib/keep-listening";
import { fileRowWords } from "@/client/lib/show-in-files";
import { toast } from "@/client/lib/toast";
import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { folderHref } from "@/shared/computer-href";
import { chatHref } from "@/shared/window/window-href";
import { type ChatId } from "@instrument-org/workspace/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";

type WorkingFiles =
  RPCOutput["workspace"]["storage"]["workingFiles"]["list"][number];

/** Chats whose files changed since a list was read: as they are now, or null once gone. */
type Changes = ReadonlyMap<ChatId, null | WorkingFiles>;

/** For each read of the list under way, what has changed since it began, which its answer may not have. */
const duringReads = new Set<Map<ChatId, null | WorkingFiles>>();

const listOptions =
  rpcClient.workspace.storage.workingFiles.list.queryOptions();

/** Sizes every work folder, with what went to the Trash or came back meanwhile. */
async function readList(
  context: Parameters<typeof listOptions.queryFn>[0],
): Promise<WorkingFiles[]> {
  const changes = new Map<ChatId, null | WorkingFiles>();
  duringReads.add(changes);
  try {
    return withChanges(await listOptions.queryFn(context), changes);
  } finally {
    duringReads.delete(changes);
  }
}

/** The list with some chats' files as they are now, biggest first as it is read. */
function withChanges(list: WorkingFiles[], changes: Changes): WorkingFiles[] {
  return [
    ...list.filter((each) => !changes.has(each.chatId)),
    ...[...changes.values()].filter((each) => each !== null),
  ].toSorted((a, b) => b.bytes - a.bytes);
}

/** The biggest work folders shown before Show all. */
const FIRST_SHOWN = 8;

/**
 * Each chat's work folder on this computer, biggest first: the files a chat
 * made while working, apart from what it saved to the Instrument folder.
 * A row shows its folder, opens its chat, or moves the folder to the Trash,
 * leaving the chat. The biggest few show first, since a handful of chats
 * hold most of it; Show all lists every one, with a search, and rows can be
 * picked to move several at once, as Memory's can. A row is named by its
 * chat, so its second line, the bar and the button all say files: a
 * checked row with Move to Trash beside it read as deleting the chat.
 *
 * Sizes come from a walk of every folder, which takes a few seconds, so a
 * move takes its rows out of the list it has rather than walking again.
 */
export function WorkingFilesSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    ...listOptions,
    queryFn: readList,
  });
  const [showsAll, setShowsAll] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [isMoving, setIsMoving] = useState(false);
  const now = useMinuteClock().getTime();
  // What any window moves to the Trash or puts back leaves the list or
  // returns to it as it does.
  useEffect(() => {
    const controller = new AbortController();
    void keepListening({
      onEach: ({
        chatId,
        files,
      }: {
        chatId: ChatId;
        files: null | WorkingFiles;
      }) => {
        change(queryClient, new Map([[chatId, files]]));
      },
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace.storage.workingFiles.events.changed.call(
          undefined,
          { signal },
        ),
    });
    return () => {
      controller.abort();
    };
  }, [queryClient]);

  const all = data ?? [];
  const words = query.trim().toLocaleLowerCase();
  const shown = showsAll
    ? all.filter((each) => each.title.toLocaleLowerCase().includes(words))
    : all.slice(0, FIRST_SHOWN);
  const order = shown.map((each) => each.chatId);
  // What Move to Trash acts on: a pick the search hides stays out of it.
  const pickedShown = order.filter((id) => picked.has(id));
  const boxes = useCheckboxRange({
    checked: picked,
    order,
    setChecked: setPicked,
  });

  if (!isLoading && all.length === 0) {
    return null;
  }
  const total = all.reduce((sum, each) => sum + each.bytes, 0);
  const rest = all.slice(FIRST_SHOWN);
  const pickedBytes = all
    .filter((each) => pickedShown.includes(each.chatId))
    .reduce((sum, each) => sum + each.bytes, 0);
  const trash = osConventions().trash;

  const move = (chats: readonly WorkingFiles[]) => {
    setIsMoving(true);
    return moveToTrash(queryClient, chats).finally(() => {
      setIsMoving(false);
      setPicked(new Set());
    });
  };

  return (
    <SettingsSection
      count={data ? formatByteSize(total) : undefined}
      // copy: neil
      description="Chats save screenshots, notes and other files while they work. You can remove the working files to free up space without deleting your chats."
      title="Working files"
    >
      <div className="flex flex-col gap-3" onKeyDown={boxes.onKeyDown}>
        {showsAll && (
          <SettingsSearch
            onChange={setQuery}
            placeholder="Search chats"
            value={query}
          />
        )}
        <SettingsCard {...settingAnchor("working-files")}>
          {isLoading ? (
            <p className="px-4 py-3.5 text-sm text-muted-foreground">
              Calculating sizes…
            </p>
          ) : (
            <ul className="divide-y divide-foreground/6">
              {shown.map((each) => (
                <WorkingFilesRow
                  isPicked={picked.has(each.chatId)}
                  isPicking={pickedShown.length > 0}
                  key={each.chatId}
                  now={now}
                  onMove={() => {
                    void move([each]);
                  }}
                  onPick={(how) => {
                    boxes.check(each.chatId, !picked.has(each.chatId), how);
                  }}
                  row={each}
                />
              ))}
              {!showsAll && rest.length > 0 && (
                <li>
                  <SettingsListRow
                    button={{
                      onClick: () => {
                        setShowsAll(true);
                      },
                    }}
                  >
                    <span className="flex items-center gap-3 text-sm">
                      <span className="flex-1 text-muted-foreground">
                        {rest.length === 1
                          ? "1 more chat"
                          : `${rest.length.toLocaleString(displayLocale)} more chats`}
                      </span>
                      <span className="text-caption text-muted-foreground tabular-nums">
                        {formatByteSize(
                          rest.reduce((sum, each) => sum + each.bytes, 0),
                        )}
                      </span>
                      <span className="flex items-center gap-1 font-medium">
                        Show all
                        <CaretRightIcon className="size-3.5 text-muted-foreground" />
                      </span>
                    </span>
                  </SettingsListRow>
                </li>
              )}
            </ul>
          )}
        </SettingsCard>
      </div>
      {pickedShown.length > 0 ? (
        <SettingsPageFoot>
          <SelectionBar
            action={`Move files to ${trash}`}
            count={pickedShown.length}
            isActing={isMoving}
            detail={formatByteSize(pickedBytes)}
            label={
              pickedShown.length === 1
                ? "Files from 1 chat"
                : `Files from ${pickedShown.length.toLocaleString(displayLocale)} chats`
            }
            onAct={() => {
              void move(
                all.filter((each) => pickedShown.includes(each.chatId)),
              );
            }}
            onClear={() => {
              setPicked(new Set());
            }}
          />
        </SettingsPageFoot>
      ) : null}
    </SettingsSection>
  );
}

/**
 * One chat's work folder: the chat's title over how many files the folder
 * has and the day of the chat's last message, which says how safe they are
 * to remove, and the folder's size. Pressing the row shows the folder in
 * Files across from the list, in place of the last row's, what there is to
 * lose in view before any of it goes; a Cmd-click or a middle click opens it
 * in a tab of its own. Its ⋯ and its right click offer that, Open Chat
 * and Move Files to Trash, and nothing else of the chat's (its other
 * places, its bookmark, its link): the row is about the files.
 */
function WorkingFilesRow({
  isPicked,
  isPicking,
  now,
  onMove,
  onPick,
  row,
}: {
  isPicked: boolean;
  /** The time it is, for whether a date needs its year. */
  now: number;
  /** Whether anything at all is picked, which keeps every box in view. */
  isPicking: boolean;
  onMove: () => void;
  /** Shift extends it over the rows from the box clicked last. */
  onPick: (how: { shiftKey: boolean }) => void;
  row: WorkingFiles;
}) {
  const gestures = useOpenGestures({
    href: chatHref(row.chatId),
    kind: "screen",
  });
  const openChat = gestures.destinations.find((entry) => entry.id === "open");
  const folder = useOpenGestures({
    href: folderHref(row.path),
    kind: "screen",
  });
  const showFiles = () => folder.primary?.run();
  const clicks = folder.opening(showFiles);
  const showOpenMenu = useShowOpenMenu();
  const words = fileRowWords();
  const rows: OpenDestination[] = [
    { id: "showInFiles", label: words.showInFiles, run: showFiles },
    ...(openChat ? [{ ...openChat, label: "Open Chat" }] : []),
    {
      id: "trash",
      label: `Move Files to ${osConventions().trash}`,
      run: onMove,
      startsGroup: true,
    },
  ];

  return (
    <li>
      <SettingsListRow
        button={{
          onAuxClick: clicks.onAuxClick,
          onClick: clicks.onClick,
          onMouseDown: clicks.onMouseDown,
          title: row.title,
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          showOpenMenu(event, rows);
        }}
        lead={
          <Checkbox
            aria-label="Select this chat’s working files"
            checked={isPicked}
            className="bg-card"
            onClick={(event) => {
              // Picked here rather than by the box, to read Shift.
              event.preventDefault();
              onPick(event);
            }}
          />
        }
        menu={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost-muted">
                <DotsThreeIcon className="size-4" weight="bold" />
                <span className="sr-only">{`More for ${row.title}`}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <LinkRowItems
                components={dropdownMenuComponents}
                destinations={rows}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        }
        leadOnTitle
        revealLead={!isPicked && !isPicking}
        selected={isPicked}
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-5 font-medium">
              {row.title}
            </span>
            <span className="block truncate text-caption text-muted-foreground">
              {filesLine(row, now)}
            </span>
          </span>
          <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
            {formatByteSize(row.bytes)}
          </span>
        </span>
      </SettingsListRow>
    </li>
  );
}

/**
 * A row's second line: how many files the folder has, and the day of the
 * chat's last message, with the year where it is not this one.
 */
function filesLine(row: WorkingFiles, now: number) {
  const files =
    row.files === 1
      ? "1 file"
      : `${row.files.toLocaleString(displayLocale)} files`;
  // copy: neil
  return `${files} · Last message ${dayOfYear(row.lastMessageAt, now)}`;
}

/** Makes changes to the list, and to what a read under way answers, without sizing every folder again. */
function change(queryClient: QueryClient, changes: Changes) {
  for (const during of duringReads) {
    for (const [chatId, files] of changes) {
      during.set(chatId, files);
    }
  }
  queryClient.setQueryData(
    listOptions.queryKey,
    (list: WorkingFiles[] | undefined) => list && withChanges(list, changes),
  );
}

/**
 * Moves each chat's work folder to the Trash in turn, takes the ones that
 * went out of the list, and offers Undo for them in one toast. One whose
 * files were gone already leaves the list too, and is not said to have moved.
 * A chat that is working is refused and says so.
 */
async function moveToTrash(
  queryClient: QueryClient,
  chats: readonly WorkingFiles[],
) {
  const moved: { chatId: ChatId; putBack: null | string; title: string }[] = [];
  const stuck: { title: string }[] = [];
  let failure: unknown;
  let areAllWorking = true;
  for (const each of chats) {
    try {
      const answer = await rpcClient.workspace.storage.workingFiles.trash.call({
        chatId: each.chatId,
      });
      // At once, so a folder put back during the moves after it stays listed.
      change(queryClient, new Map([[each.chatId, null]]));
      if (answer.moved) {
        moved.push({
          chatId: each.chatId,
          putBack: answer.putBack,
          title: each.title,
        });
      }
    } catch (error) {
      failure = error;
      areAllWorking &&=
        error instanceof ORPCError && error.code === "CHAT_WORKING";
      stuck.push(each);
    }
  }
  const trash = osConventions().trash;
  if (failure !== undefined) {
    toast.error(`Couldn’t move the working files to the ${trash}`, {
      cause: failure,
      ...(areAllWorking && {
        description:
          stuck.length === 1
            ? "This chat is working. Try again when it’s done."
            : "These chats are working. Try again when they’re done.",
      }),
      line: titlesLine(stuck),
    });
  }
  const [first] = moved;
  if (!first) {
    return;
  }
  const backs = moved.flatMap((each) =>
    each.putBack === null ? [] : [{ ...each, putBack: each.putBack }],
  );
  toastWithUndo(
    `Moved the working files to the ${trash}`,
    backs.length === moved.length
      ? {
          journalIds: backs.map((each) => each.putBack),
          undo: () => {
            void putBack(queryClient, backs);
          },
        }
      : null,
    {
      ...aboutChat(first.title),
      line: titlesLine(moved),
    },
  );
}

function titlesLine(chats: readonly { title: string }[]): ToastLine {
  return {
    text: chats[0]?.title ?? "",
    ...(chats.length > 1 && { after: moreWords(chats.length - 1) }),
  };
}

async function putBack(
  queryClient: QueryClient,
  backs: readonly { chatId: ChatId; putBack: string; title: string }[],
) {
  const stuck: { title: string }[] = [];
  let failure: unknown;
  for (const { chatId, putBack: journalId, title } of backs) {
    try {
      await rpcClient.workspace.storage.workingFiles.putBack.call({
        chatId,
        putBack: journalId,
      });
    } catch (error) {
      failure = error;
      stuck.push({ title });
    }
  }
  if (failure !== undefined) {
    toast.error("Couldn’t restore the working files", {
      cause: failure,
      description: `They’re in the ${osConventions().trash}.`,
      line: titlesLine(stuck),
    });
  }
  await queryClient.invalidateQueries({
    queryKey: rpcClient.workspace.storage.workingFiles.list.key(),
  });
}
