import { ORPCError } from "@orpc/client";
import { displayLocale } from "@/client/lib/display-locale";
import type { ToastLine } from "@/client/lib/toast-list";
import { aboutChat, moreWords } from "@/client/components/toast-leads";
import { SelectionBar } from "@/client/components/selection-bar";
import { RelativeTime } from "@/client/components/relative-time";
import {
  SettingsCard,
  SettingsListRow,
  SettingsSearch,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { Button } from "@/client/components/ui/button";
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
import { fileRowWords, showInFolder } from "@/client/lib/show-in-files";
import { toast } from "@/client/lib/toast";
import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { chatHref } from "@/shared/window/window-href";
import { type ChatId } from "@instrument-org/workspace/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";

type WorkingFiles =
  RPCOutput["workspace"]["storage"]["workingFiles"]["list"][number];

/** The biggest work folders shown before Show all. */
const FIRST_SHOWN = 8;

/**
 * Each chat's work folder on this computer, biggest first: the files a chat
 * made while working, apart from what it saved to the Instrument folder.
 * A row opens its chat, shows its folder, or moves the folder to the Trash,
 * leaving the chat. The biggest few show first, since a handful of chats
 * hold most of it; Show all lists every one, with a search, and rows can be
 * picked to move several at once, as Memory's can.
 *
 * Sizes come from a walk of every folder, which takes a few seconds, so a
 * move takes its rows out of the list it has rather than walking again.
 */
export function WorkingFilesSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery(
    rpcClient.workspace.storage.workingFiles.list.queryOptions(),
  );
  const [showsAll, setShowsAll] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [isMoving, setIsMoving] = useState(false);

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
      // copy: jeremy
      description="Chats save screenshots, notes and other files while they work. You can remove them to free up space without deleting your chats."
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
        <SelectionBar
          action={fileRowWords().trash}
          className="sticky"
          count={pickedShown.length}
          isActing={isMoving}
          onAct={() => {
            void move(all.filter((each) => pickedShown.includes(each.chatId)));
          }}
          onClear={() => {
            setPicked(new Set());
          }}
        />
      ) : null}
    </SettingsSection>
  );
}

/**
 * One chat's work folder: the chat's title over when its last message was,
 * and the folder's size. Pressing it opens the chat; its ⋯ and its right
 * click add Show in Files and Move to Trash.
 */
function WorkingFilesRow({
  isPicked,
  isPicking,
  onMove,
  onPick,
  row,
}: {
  isPicked: boolean;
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
  const open = gestures.destinations.find((entry) => entry.id === "open");
  const clicks = gestures.opening(() => {
    open?.run();
  });
  const showOpenMenu = useShowOpenMenu();
  const words = fileRowWords();
  const rows: OpenDestination[] = [
    ...gestures.destinations,
    {
      id: "showInFiles",
      label: words.showInFiles,
      run: () => {
        void showInFolder(row.path, { kind: "folder" });
      },
      startsGroup: true,
    },
    { id: "trash", label: words.trash, run: onMove, startsGroup: true },
  ];

  return (
    <li>
      <SettingsListRow
        button={{
          disabled: open === undefined,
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
        revealLead={!isPicked && !isPicking}
        selected={isPicked}
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-5 font-medium">
              {row.title}
            </span>
            <span className="block truncate text-caption text-muted-foreground">
              Last message{" "}
              <RelativeTime
                date={new Date(row.lastMessageAt)}
                tooltip={false}
              />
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
 * Moves each chat's work folder to the Trash in turn, takes the ones that
 * went out of the list, and offers Undo for them in one toast. A chat that
 * is working is refused and says so.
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
      moved.push({
        chatId: each.chatId,
        putBack: answer.putBack,
        title: each.title,
      });
    } catch (error) {
      failure = error;
      areAllWorking &&=
        error instanceof ORPCError && error.code === "CHAT_WORKING";
      stuck.push(each);
    }
  }
  const gone = new Set<string>(moved.map((each) => each.chatId));
  queryClient.setQueryData(
    rpcClient.workspace.storage.workingFiles.list.queryKey(),
    (list: WorkingFiles[] | undefined) =>
      list?.filter((each) => !gone.has(each.chatId)),
  );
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
