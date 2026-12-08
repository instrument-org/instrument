import { settingAnchor } from "@/client/components/settings/settings-index";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/** How many chats still on their way are named; the rest are counted. */
const ARRIVING_SHOWN = 20;

/**
 * How this computer's copy of the workspace's chats and settings stands
 * against the workspace folder: what is still downloading or waiting to be
 * copied, and which chats are not here yet or could not be copied.
 */
export function StorageSync() {
  const { data: sync } = useQuery(
    rpcClient.workspace.storage.live.recordsSync.experimental_liveOptions(),
  );
  if (!sync) {
    return null;
  }
  const arrivingMore = sync.arriving.length - ARRIVING_SHOWN;
  return (
    <section className="space-y-2" {...settingAnchor("sync")}>
      <h4 className="text-sm font-medium text-muted-foreground">Sync</h4>
      <p className="text-sm text-muted-foreground">{syncSentence(sync)}</p>
      {(sync.downloads > 0 || sync.toSend > 0) && (
        <ul className="text-sm text-muted-foreground">
          {sync.downloads > 0 && (
            <li>{countOf(sync.downloads, "file")} downloading</li>
          )}
          {sync.toSend > 0 && (
            <li>{countOf(sync.toSend, "file")} waiting to sync</li>
          )}
        </ul>
      )}
      {sync.arriving.length > 0 && (
        <ChatList
          heading="Not downloaded yet"
          rows={[
            ...sync.arriving.slice(0, ARRIVING_SHOWN).map((chat) => ({
              chat,
              name: chat,
            })),
            ...(arrivingMore > 0
              ? [
                  {
                    chat: "",
                    name: `and ${countOf(arrivingMore, "more chat")}`,
                  },
                ]
              : []),
          ]}
        />
      )}
      {sync.failed.length > 0 && (
        <ChatList
          heading="Couldn’t sync"
          rows={sync.failed.map((each) => ({
            chat: each.chat,
            name: each.title ?? each.chat,
            note: each.error,
          }))}
        />
      )}
    </section>
  );
}

function syncSentence(sync: {
  arriving: string[];
  downloads: number;
  heldUp: boolean;
  lookedOnce: boolean;
  toSend: number;
}): string {
  if (sync.heldUp) {
    return "The workspace folder isn’t responding, so syncing is paused. Chats work as usual on this computer.";
  }
  if (!sync.lookedOnce) {
    return "Checking the workspace folder…";
  }
  if (sync.arriving.length > 0) {
    return `Downloading ${countOf(sync.arriving.length, "chat")}. Each one appears in your chats once it’s downloaded.`;
  }
  if (sync.downloads > 0 || sync.toSend > 0) {
    return "Syncing with the workspace folder…";
  }
  return "Chats and settings on this computer are up to date with the workspace folder.";
}

function ChatList({
  heading,
  rows,
}: {
  heading: string;
  rows: { chat: string; name: string; note?: string }[];
}) {
  return (
    <div className="space-y-1">
      <h5 className="text-sm font-medium">{heading}</h5>
      <ul className="divide-y overflow-hidden rounded-lg border text-sm">
        {rows.map((row) => (
          <li className="px-3 py-2" key={`${row.chat}:${row.name}`}>
            <div className="truncate">{row.name}</div>
            {row.note && (
              <div className="truncate text-muted-foreground">{row.note}</div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
