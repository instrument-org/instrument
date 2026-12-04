import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { useQuery } from "@tanstack/react-query";
import { use, useState } from "react";

import { FileTypeIcon } from "../extend/file-system";
import { PageFavicon } from "../favicon";
import { useAppsBySlug } from "../window/apps-by-slug";
import { describedTab } from "../window/group-awareness";
import { useGroupTab } from "../window/group-tab";
import { HoldMarks } from "../window/hold-marks";
import { nameOf } from "../window/host-path";
import { type OpenAsk } from "../window/open-ask";
import { useWindowTabs } from "../window/window-tabs";
import { withoutWww } from "@instrument-org/shared";

/** A tab as the chat's records last saw it beside the chat. */
type LeftOpenTab = {
  address: string;
  byAgent?: boolean;
  ids: string[];
  wasUp?: boolean;
  kind: string;
  title: string;
};

/**
 * The tabs the chat had open beside it when the person last sent from it,
 * as one muted line under its last reply: how many and from when, their
 * marks as the side panel's chat row draws them, and Reopen. The line opens
 * a menu with a row per tab.
 *
 * Counted are the tabs the person opened and every tab that was up on its
 * side at a send; the pages Instrument opened behind those, which the person never had in
 * front, wait in a row of their own in the menu, and Reopen leaves them out.
 *
 * Shown only once the chat has been closed and opened again: while the
 * chat's tab is the one its records last saw, its group is the one it left.
 *
 * Which tabs are missing is settled when the chat comes up, or when a send
 * records the group again: a tab the person closes while reading the chat
 * does not bring the line back, and the line goes once its tabs are open
 * beside the chat again, or as soon as Reopen or Reopen All is pressed, so
 * a page that opens at another address does not keep it up.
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
  const appsBySlug = useAppsBySlug();
  const groupTabs =
    groupTab?.group === undefined
      ? []
      : windowTabs
          .layoutOf(groupTab.group)
          .sides.flatMap((side) => side.tabs)
          .map((tab) => ({
            described: describedTab({ titleOf: () => "", windowTabs }, tab),
            id: tab.id,
          }));
  // The chat's tab as its records last saw it is still the one it is in, so
  // the chat was never closed and its group is the one it left.
  const isTabRecorded =
    data?.chatTab !== undefined &&
    groupTabs.some(
      (tab) => tab.id === groupTab?.id && tab.described.id === data.chatTab,
    );
  // A tab is still open by its id, which follows it as it navigates, or by
  // its address, which a reopened tab shows under a new id.
  const openHere = new Set(
    groupTabs.flatMap(({ described }) => [described.id, described.address]),
  );
  const isOpenHere = (tab: LeftOpenTab) =>
    openHere.has(tab.address) || tab.ids.some((id) => openHere.has(id));
  // The tabs missing as the chat came up, or as its group was last recorded.
  const [missing, setMissing] = useState<{
    addresses: Set<string>;
    at: number;
  }>();
  // When the record the person last pressed Reopen or Reopen All on was made.
  const [reopenedAt, setReopenedAt] = useState<number>();
  if (data && missing?.at !== data.at.getTime()) {
    setMissing({
      addresses: new Set(
        data.tabs.filter((tab) => !isOpenHere(tab)).map((tab) => tab.address),
      ),
      at: data.at.getTime(),
    });
  }
  if (
    !data ||
    !missing ||
    isTabRecorded ||
    reopenedAt === data.at.getTime() ||
    (!openPage && !openFile)
  ) {
    return null;
  }
  const away = data.tabs.filter(
    (tab) => missing.addresses.has(tab.address) && !isOpenHere(tab),
  );
  const counted = away.filter(
    (tab) => tab.byAgent !== true || tab.wasUp === true,
  );
  const behind = away.filter(
    (tab) => tab.byAgent === true && tab.wasUp !== true,
  );
  if (counted.length === 0) {
    return null;
  }
  const open = (tab: LeftOpenTab, ask: OpenAsk) => {
    if (tab.kind === "website") {
      openPage?.(tab.address, ask);
    } else {
      openFile?.(
        tab.kind === "folder" && !tab.address.endsWith("/")
          ? `${tab.address}/`
          : tab.address,
        ask,
      );
    }
  };
  const reopen = (tabs: readonly LeftOpenTab[]) => {
    tabs.forEach((tab, index) => {
      open(tab, { gesture: index === 0 ? "newTab" : "background" });
    });
  };
  // Reopen and Reopen All take the line away with them.
  const reopenCounted = () => {
    setReopenedAt(data.at.getTime());
    reopen(counted);
  };
  const when = dayOf(data.at);
  const rows = (tabs: readonly LeftOpenTab[]) =>
    tabs.map((tab) => (
      <DropdownMenuItem
        key={tab.address}
        onSelect={() => {
          open(tab, { gesture: "newTab" });
        }}
      >
        <TabIcon tab={tab} />
        <span className="min-w-0 flex-1 truncate">{titleOf(tab)}</span>
        <span className="shrink-0 pl-3 text-xs text-muted-foreground">
          {whereOf(tab)}
        </span>
      </DropdownMenuItem>
    ));
  return (
    <div className="-mt-1 flex h-7 items-center gap-1.5 text-[13px] text-muted-foreground">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="-ml-1.5 flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted/60 data-[state=open]:text-foreground"
            type="button"
          >
            <TabGroupIcon className="size-3.5" />
            <span>
              {counted.length === 1 ? "1 tab" : `${counted.length} tabs`} from{" "}
              {when}
            </span>
            <CaretDownIcon className="size-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-96">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            Open beside this chat{" "}
            {when === "today" || when === "yesterday" ? when : `on ${when}`}
          </DropdownMenuLabel>
          {rows(counted)}
          {behind.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="text-muted-foreground">
                {behind.length} more Instrument opened
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-96 w-96 overflow-y-auto scroll-fade-none">
                {rows(behind)}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    reopen(behind);
                  }}
                >
                  Reopen These {behind.length}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={reopenCounted}>
            Reopen All
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <HoldMarks
        appsBySlug={appsBySlug}
        chatId={chatId}
        holds={{
          apps: [],
          files: counted
            .filter((tab) => tab.kind !== "website")
            .map((tab) =>
              tab.kind === "folder" && !tab.address.endsWith("/")
                ? `${tab.address}/`
                : tab.address,
            ),
          sites: counted
            .filter((tab) => tab.kind === "website")
            .map((tab) => hostOf(tab.address)),
        }}
      />
      <span aria-hidden className="px-0.5 text-muted-foreground/50">
        ·
      </span>
      <button
        className="h-7 shrink-0 rounded-md px-1.5 font-medium text-foreground/75 outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={reopenCounted}
        type="button"
      >
        Reopen
      </button>
    </div>
  );
}

function TabIcon({ tab }: { tab: LeftOpenTab }) {
  if (tab.kind === "website") {
    return (
      <PageFavicon className="size-4" hasTooltip={false} url={tab.address} />
    );
  }
  if (tab.kind === "folder") {
    return <SystemFolderIcon className="size-4 shrink-0" />;
  }
  return (
    <FileTypeIcon className="size-4 shrink-0" fileName={nameOf(tab.address)} />
  );
}

/** A tab by the title it had, else by its file's or folder's name. */
function titleOf(tab: LeftOpenTab): string {
  return tab.title || nameOf(tab.address);
}

/** Where a tab is, after its title: a page's site, a file's or folder's folder. */
function whereOf(tab: LeftOpenTab): string {
  if (tab.kind === "website") {
    return withoutWww(hostOf(tab.address));
  }
  const trimmed = tab.address.replace(/\/+$/, "");
  return nameOf(trimmed.slice(0, Math.max(0, trimmed.lastIndexOf("/"))));
}

function hostOf(address: string): string {
  return URL.canParse(address) ? new URL(address).host : address;
}

/** When the group was recorded, as a person says a day: today, yesterday, or its date. */
function dayOf(at: Date): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Math.ceil((start.getTime() - at.getTime()) / 86_400_000);
  if (days <= 0) {
    return "today";
  }
  if (days === 1) {
    return "yesterday";
  }
  return at.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
