import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { rpcClient } from "@/client/rpc/client";
import { cn } from "@/client/lib/utils";
import { type ChatId } from "@instrument-org/workspace/client";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { useQuery } from "@tanstack/react-query";
import { use } from "react";

import { FileTypeIcon } from "../extend/file-system";
import { PageFavicon } from "../favicon";
import { describedTab } from "../window/group-awareness";
import { useGroupTab } from "../window/group-tab";
import { segmentsOf } from "../window/host-path";
import { useWindowTabs } from "../window/window-tabs";

type LeftOpenTab = { address: string; kind: string; title: string };

/**
 * The pages, files and folders the chat had open beside it when the person
 * last sent from it, as a line at the end of the chat: each opens again
 * beside the chat, and Reopen All opens every one not open. One already open
 * in the chat's tab group is drawn lit, and with all of them open the line
 * says so.
 */
export function LeftOpenLine({ chatId }: { chatId: ChatId }) {
  const { data } = useQuery(
    rpcClient.workspace.chats.live.leftOpen.experimental_liveOptions({
      input: { id: chatId },
    }),
  );
  const openPage = use(PageOpenContext);
  const openFile = use(FileOpenContext);
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
  if (!data || (!openPage && !openFile)) {
    return null;
  }
  const openHere = new Set(
    groupTab?.group === undefined
      ? []
      : windowTabs
          .layoutOf(groupTab.group)
          .sides.flatMap((side) => side.tabs)
          .map(
            (tab) =>
              describedTab({ titleOf: () => "", windowTabs }, tab).address,
          ),
  );
  const closed = data.tabs.filter((tab) => !openHere.has(tab.address));
  const open = (
    tab: LeftOpenTab,
    options?: { behind?: boolean; newTab?: boolean },
  ) => {
    if (tab.kind === "website") {
      openPage?.(tab.address, options);
    } else {
      openFile?.(
        tab.kind === "folder" && !tab.address.endsWith("/")
          ? `${tab.address}/`
          : tab.address,
        options,
      );
    }
  };
  return (
    <div aria-label="Open when you left" className="mt-2" role="group">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="shrink-0">
          {closed.length === 0
            ? "Open beside this chat"
            : `Open when you left, ${data.at.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {data.tabs.map((tab) => (
          <button
            className={cn(
              "flex h-7 max-w-64 items-center gap-1.5 rounded-md border px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
              openHere.has(tab.address)
                ? "border-transparent bg-accent text-foreground"
                : "border-border text-foreground/85 hover:bg-muted/60",
            )}
            key={tab.address}
            onClick={() => {
              open(tab);
            }}
            title={tab.address}
            type="button"
          >
            <TabIcon tab={tab} />
            <span className="min-w-0 truncate">{titleOf(tab)}</span>
          </button>
        ))}
        {closed.length > 0 && (
          <button
            className="h-7 rounded-md px-2 text-[13px] font-medium text-foreground/80 outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              closed.forEach((tab, index) => {
                open(tab, index === 0 ? { newTab: true } : { behind: true });
              });
            }}
            type="button"
          >
            {closed.length === 1 ? "Reopen" : "Reopen All"}
          </button>
        )}
      </div>
    </div>
  );
}

function TabIcon({ tab }: { tab: LeftOpenTab }) {
  if (tab.kind === "website") {
    return (
      <PageFavicon className="size-3.5" hasTooltip={false} url={tab.address} />
    );
  }
  if (tab.kind === "folder") {
    return (
      <FolderSimpleIcon className="size-3.5 shrink-0 text-muted-foreground" />
    );
  }
  return <FileTypeIcon className="size-3.5 shrink-0" fileName={tab.address} />;
}

/** A tab by the title it had, else by its file's or folder's name. */
function titleOf(tab: LeftOpenTab): string {
  return tab.title || (segmentsOf(tab.address).at(-1) ?? tab.address);
}
