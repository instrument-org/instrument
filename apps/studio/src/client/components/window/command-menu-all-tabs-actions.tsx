import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { CommandShortcut } from "@/client/components/ui/command";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { noResultsFor } from "@/client/lib/no-results";
import { cn } from "@/client/lib/utils";
import { type WindowTab } from "@/shared/window/window-tab";
import { useQuery } from "@tanstack/react-query";
import { type MouseEvent, type ReactNode, type Ref } from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { chatListOptions } from "./chat-list-query";
import { type ScopedCommand, useMenuCommands } from "./command-menu-commands";
import { TabMark } from "./row-half";
import { useShell } from "./shell-context";
import { useTabTitle } from "./tab-title";

/**
 * The menu's commands All Tabs lists for the tab picked, in its order: the
 * ones that act on the tab they are given, wherever it is. The rest act on
 * what is on screen.
 */
const TAB_COMMANDS = [
  "stop-chat",
  "close-tab",
  "close-other-tabs",
  "close-tabs-left",
  "close-tabs-right",
  "move-to-other-side",
  "move-tab-to-new-group",
  "move-tab-to-group",
  "move-tab-to-new-window",
];

/** The same for the tab group of the tab picked. */
const GROUP_COMMANDS = [
  "close-tab-group",
  "close-other-tab-groups",
  "close-split-keep-both",
  "pin-tab-group",
  "pin-project",
  "duplicate-tab-group",
  "move-tab-group-to-new-window",
];

/** The commands whose chord All Tabs answers for the tab picked, so it is said beside them. */
const CHORD_ANSWERED = new Set(["close-tab", "close-tab-group"]);

/** One thing the tab picked or its tab group can do, as All Tabs lists it. */
export interface PickedAction {
  chord?: ScopedCommand["chord"];
  icon: ReactNode;
  id: string;
  label: string;
  /** What the words typed matched in the label. */
  ranges: null | number[];
  run: () => void;
}

/**
 * What the command menu's commands offer for a tab and for its tab group
 * (`useMenuCommands`), kept to the ones that reach a tab no matter which tab
 * group is on screen.
 */
export function usePickedTabCommands({
  closeGroups,
  tab,
}: {
  closeGroups: (groups: string[], keep?: string) => void;
  tab: undefined | WindowTab;
}): { ofGroup: ScopedCommand[]; ofTab: ScopedCommand[] } {
  const { data: chats = [] } = useQuery(chatListOptions());
  const { commands } = useMenuCommands({
    chats,
    closeGroups,
    developerMode: false,
    // Only Duplicate Tab opens a page, which All Tabs leaves out.
    openPage: () => undefined,
    tab,
  });
  const listed = (ids: readonly string[]) =>
    ids.flatMap((id) =>
      commands
        .filter((command) => command.id === id)
        .map(({ chord, ...command }) => ({
          ...command,
          ...(chord !== undefined && CHORD_ANSWERED.has(id) ? { chord } : {}),
        })),
    );
  return { ofGroup: listed(GROUP_COMMANDS), ofTab: listed(TAB_COMMANDS) };
}

/**
 * The actions of the tab picked in All Tabs, where its list of tab groups
 * was: the tab's under its mark and title, then its tab group's under the
 * group's name.
 */
export function PickedActions({
  groupName,
  id,
  ofGroup,
  ofTab,
  onMove,
  optionId,
  picked,
  ref,
  tab,
  words,
}: {
  /** The name the person gave the tab group, if any. */
  groupName: string | undefined;
  id: string;
  ofGroup: readonly PickedAction[];
  ofTab: readonly PickedAction[];
  onMove: (action: string, event: MouseEvent) => void;
  /** An action's element id. */
  optionId: (action: string) => string;
  picked: string | undefined;
  ref: Ref<HTMLDivElement>;
  tab: WindowTab;
  words: string;
}) {
  const { chatTitles } = useShell();
  const appsBySlug = useAppsBySlug();
  const titleOfTab = useTabTitle(chatTitles);
  const sections = [
    {
      actions: ofTab,
      heading: (
        <>
          <TabMark appsBySlug={appsBySlug} chatTitles={chatTitles} tab={tab} />
          <span className="truncate">{titleOfTab(tab)}</span>
        </>
      ),
      key: "tab",
    },
    {
      actions: ofGroup,
      heading: <span className="truncate">{groupName ?? "Tab group"}</span>,
      key: "group",
    },
  ].filter((section) => section.actions.length > 0);
  return (
    <div
      aria-label="Actions"
      className="w-84 min-w-52 shrink overflow-y-auto scroll-fade-y"
      id={id}
      ref={ref}
      role="listbox"
    >
      {sections.length === 0 && (
        <div className="flex h-24 items-center justify-center px-2.5 text-center text-[13px] text-muted-foreground">
          {noResultsFor(words)}
        </div>
      )}
      {sections.map((section, index) => (
        <div key={section.key}>
          <div
            className={cn(
              "flex items-center gap-1.5 px-2.5 pb-1 text-xs leading-4 font-medium text-muted-foreground",
              index === 0 ? "pt-1" : "pt-5",
            )}
          >
            {section.heading}
          </div>
          {section.actions.map((action) => (
            <div
              aria-selected={action.id === picked}
              // The command menu's own row for a command.
              className="relative flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] leading-5 font-medium text-foreground/85 outline-hidden select-none data-[selected=true]:bg-foreground/6 data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"
              data-selected={action.id === picked}
              id={optionId(action.id)}
              key={action.id}
              onClick={action.run}
              onMouseMove={(event) => {
                onMove(action.id, event);
              }}
              role="option"
            >
              <span className="flex size-4 shrink-0 items-center justify-center opacity-60">
                {action.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">
                <FuzzyHighlight ranges={action.ranges} text={action.label} />
              </span>
              {action.chord === undefined ? null : (
                <CommandShortcut className="pl-2 font-normal text-muted-foreground/80">
                  {formatAcceleratorText(action.chord)}
                </CommandShortcut>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
