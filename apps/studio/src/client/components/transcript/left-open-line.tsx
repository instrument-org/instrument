import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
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
import { Button } from "@/client/components/ui/button";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { useQuery } from "@tanstack/react-query";
import { use, useState } from "react";

import { FileTypeIcon } from "../extend/file-system-icons";
import { PageFavicon } from "../favicon";
import { describedTab } from "@/shared/window/group-awareness";
import { useGroupTab } from "../window/group-tab";
import { nameOf } from "@/shared/window/host-path";
import { type OpenAsk } from "../window/open-ask";
import { useWindowTabs } from "../window/window-tabs";
import { WindowContext } from "../window/context";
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
 * as one line under its last reply: a mark for each, how many and from when,
 * and a Reopen button. The marks and count open a menu with a row per tab.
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
  const openTabs = use(WindowContext)?.openTabs;
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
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
    !openTabs ||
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
  const pathOf = (tab: LeftOpenTab) =>
    tab.kind === "folder" && !tab.address.endsWith("/")
      ? `${tab.address}/`
      : tab.address;
  const open = (tab: LeftOpenTab, ask: OpenAsk) => {
    if (tab.kind === "website") {
      openPage?.(tab.address, ask);
    } else {
      openFile?.(pathOf(tab), ask);
    }
  };
  // Together, so a page is never placed before the file asked ahead of it
  // has found its address (`openTabs`).
  const reopen = (tabs: readonly LeftOpenTab[]) => {
    openTabs(
      tabs.map((tab) =>
        tab.kind === "website"
          ? { kind: "page", url: tab.address }
          : { kind: "path", path: pathOf(tab) },
      ),
    );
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
    <div className="-mt-1 flex h-7 items-center gap-3 text-[13px]">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="group -ml-1.5 flex h-7 min-w-0 items-center gap-2.5 rounded-lg pr-2 pl-1.5 text-foreground outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted/60"
            type="button"
          >
            <span className="flex shrink-0 items-center gap-1.5">
              {marksOf(counted).map((tab) => (
                <TabIcon key={tab.address} tab={tab} />
              ))}
            </span>
            <span className="truncate">
              {counted.length === 1 ? "1 tab" : `${counted.length} tabs`} from{" "}
              {when}
            </span>
            <CaretDownIcon className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[state=open]:opacity-100" />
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
      <Button onClick={reopenCounted} size="xs" variant="brand">
        Reopen
      </Button>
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

/** How many marks the line shows before its count stands for the rest. */
const MARKS_SHOWN = 5;

/**
 * The tabs the line marks, one per icon: a site, folders, a kind of file,
 * so two pages of one site show one mark, up to MARKS_SHOWN.
 */
function marksOf(tabs: readonly LeftOpenTab[]): LeftOpenTab[] {
  const seen = new Set<string>();
  return tabs
    .filter((tab) => {
      const key =
        tab.kind === "website"
          ? hostOf(tab.address)
          : tab.kind === "folder"
            ? "folder"
            : (nameOf(tab.address).split(".").pop() ?? "");
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, MARKS_SHOWN);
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
