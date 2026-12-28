import { displayLocale } from "@/client/lib/display-locale";
import { shownName } from "@instrument-org/shared";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { useQuery } from "@tanstack/react-query";
import { use, useState } from "react";

import { FileTypeIcon } from "../extend/file-system-icons";
import { PageFavicon } from "../favicon";
import { describedTab } from "@/shared/window/group-awareness";
import { useGroupTab } from "../window/group-tab";
import { useWindowTabs } from "../window/window-tabs";
import { WindowContext } from "../window/context";

/** A tab as the chat's records last saw it beside the chat. */
type LeftOpenTab = {
  address: string;
  byAgent?: boolean;
  ids: string[];
  wasUp?: boolean;
  kind: string;
  title: string;
};

/** What the chat had open beside it, asked where the chat loads and read by its line. */
export function leftOpenOptions(chatId: ChatId) {
  return rpcClient.workspace.chats.live.leftOpen.experimental_liveOptions({
    input: { id: chatId },
  });
}

/**
 * The tabs the chat had open beside it when the person last sent from it,
 * as one button under its last reply: a mark for each, then how many and
 * from when. Pressing it reopens them together.
 *
 * Counted are the tabs the person opened and every tab that was up on its
 * side at a send; the pages Instrument opened behind those, which the person
 * never had in front, are left out.
 *
 * Shown only once the chat has been closed and opened again: while the
 * chat's tab is the one its records last saw, its group is the one it left.
 *
 * Which tabs are missing is settled when the chat comes up, or when a send
 * records the group again: a tab the person closes while reading the chat
 * does not bring the line back, and the line goes once its tabs are open
 * beside the chat again, or as soon as the button is pressed, so
 * a page that opens at another address does not keep it up.
 */
export function LeftOpenLine({ chatId }: { chatId: ChatId }) {
  const { data } = useQuery(leftOpenOptions(chatId));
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
  // When the record the person last pressed the button on was made.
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
  if (counted.length === 0) {
    return null;
  }
  const pathOf = (tab: LeftOpenTab) =>
    tab.kind === "folder" && !tab.address.endsWith("/")
      ? `${tab.address}/`
      : tab.address;
  // Together, so a page is never placed before the file asked ahead of it
  // has found its address (`openTabs`). The button takes the line away with
  // it.
  const reopen = () => {
    setReopenedAt(data.at.getTime());
    openTabs(
      counted.map((tab) =>
        tab.kind === "website"
          ? { kind: "page", url: tab.address }
          : { kind: "path", path: pathOf(tab) },
      ),
    );
  };
  const [only] = counted;
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className="h-px min-w-6 flex-1 bg-foreground/8" />
      <button
        className="flex h-8 min-w-0 items-center gap-2 rounded-full bg-linear-to-b from-card to-muted/25 pr-2.5 pl-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.1),inset_0_1px_0_rgb(255_255_255/0.9),0_1px_2px_rgb(0_0_0/0.06)] outline-none hover:to-muted focus-visible:ring-2 focus-visible:ring-ring dark:from-white/6 dark:to-white/4 dark:shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.1),inset_0_1px_0_rgb(255_255_255/0.05),0_1px_2px_rgb(0_0_0/0.3)] dark:hover:from-white/8 dark:hover:to-white/6 dark:active:from-white/5 dark:active:to-white/5"
        onClick={reopen}
        type="button"
      >
        <span aria-hidden className="flex shrink-0 items-center gap-1.5">
          {marksOf(counted).map((tab) => (
            <TabIcon key={tab.address} tab={tab} />
          ))}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="max-w-72 min-w-0 truncate font-medium">
            {counted.length === 1 && only
              ? `Reopen ${titleOf(only)}`
              : `Reopen ${counted.length} tabs`}
          </span>
          {counted.length > 1 && (
            <span className="shrink-0 text-muted-foreground">
              from {dayOf(data.at)}
            </span>
          )}
        </span>
        <ArrowCounterClockwiseIcon className="size-4 shrink-0 text-muted-foreground" />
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
    <FileTypeIcon
      className="size-4 shrink-0"
      fileName={shownName(tab.address)}
    />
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
            : (shownName(tab.address).split(".").pop() ?? "");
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
  return tab.title || shownName(tab.address);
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
  return at.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "short",
  });
}
