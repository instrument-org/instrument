import { displayLocale } from "@/client/lib/display-locale";
import { RelativeTime } from "@/client/components/relative-time";
import {
  SettingsCard,
  SettingsCardPart,
  SettingsListRow,
  SettingsSearch,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { Button } from "@/client/components/ui/button";
import { putChatBack } from "@/client/components/window/delete-chat";
import {
  useOpenGestures,
  useShowOpenMenu,
} from "@/client/hooks/use-open-target";
import { rpcClient } from "@/client/rpc/client";
import { chatHref } from "@/shared/window/window-href";
import { type DeletedChat } from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

/** The chats deleted last, shown before Show all. */
const FIRST_SHOWN = 8;

/**
 * The deleted chats, the last deleted first, each with when it was deleted,
 * what it takes up on this computer, and Put Back. The first few show, and
 * Show all lists every one, with a search. With none, one line keeps the
 * section's place, so a person who has never deleted a chat can see where
 * one would be.
 */
export function DeletedChatsSection() {
  const { data } = useQuery(
    rpcClient.workspace.chats.live.deleted.experimental_liveOptions(),
  );
  const [showsAll, setShowsAll] = useState(false);
  const [query, setQuery] = useState("");
  if (!data) {
    return null;
  }
  const words = query.trim().toLocaleLowerCase();
  const shown = showsAll
    ? data.filter((each) => each.title.toLocaleLowerCase().includes(words))
    : data.slice(0, FIRST_SHOWN);
  const rest = data.length - FIRST_SHOWN;
  return (
    <SettingsSection
      count={
        data.length > 0 ? data.length.toLocaleString(displayLocale) : undefined
      }
      title="Deleted chats"
    >
      {showsAll && data.length > 0 && (
        <SettingsSearch
          onChange={setQuery}
          placeholder="Search deleted chats"
          value={query}
        />
      )}
      <SettingsCard {...settingAnchor("deleted-chats")}>
        {data.length === 0 ? (
          <SettingsCardPart className="text-sm text-muted-foreground">
            No deleted chats
          </SettingsCardPart>
        ) : (
          <ul className="divide-y divide-foreground/6">
            {shown.map((chat) => (
              <DeletedChatRow chat={chat} key={chat.id} />
            ))}
            {!showsAll && rest > 0 && (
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
                      {rest === 1
                        ? "1 more chat"
                        : `${rest.toLocaleString(displayLocale)} more chats`}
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
    </SettingsSection>
  );
}

/** One deleted chat. Pressing it opens the chat, to read before putting it back. */
function DeletedChatRow({ chat }: { chat: DeletedChat }) {
  const queryClient = useQueryClient();
  const { data: size } = useQuery(
    rpcClient.workspace.storage.deletedChats.size.queryOptions({
      input: { id: chat.id },
      // It may have been put back and added to since it was last shown here.
      staleTime: 0,
    }),
  );
  const putBack = useMutation({
    mutationFn: () => putChatBack(queryClient, chat),
  });
  const gestures = useOpenGestures({ href: chatHref(chat.id), kind: "screen" });
  const open = gestures.destinations.find((entry) => entry.id === "open");
  const clicks = gestures.opening(() => {
    open?.run();
  });
  const showOpenMenu = useShowOpenMenu();
  return (
    <li>
      <SettingsListRow
        button={{
          disabled: open === undefined,
          onAuxClick: clicks.onAuxClick,
          onClick: clicks.onClick,
          onMouseDown: clicks.onMouseDown,
          title: chat.title,
        }}
        end={
          <Button
            disabled={putBack.isPending}
            onClick={() => {
              putBack.mutate();
            }}
            size="sm"
          >
            Put Back
          </Button>
        }
        onContextMenu={(event) => {
          event.preventDefault();
          showOpenMenu(event, gestures.destinations);
        }}
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-5 font-medium">
              {chat.title}
            </span>
            {chat.deletedAt !== undefined && (
              <span className="block truncate text-caption text-muted-foreground">
                Deleted <RelativeTime date={new Date(chat.deletedAt)} />
              </span>
            )}
          </span>
          {size && (
            <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
              {formatByteSize(size.bytes)}
            </span>
          )}
        </span>
      </SettingsListRow>
    </li>
  );
}
