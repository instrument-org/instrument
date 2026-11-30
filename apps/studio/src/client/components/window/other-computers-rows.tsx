import { formatRelativeTime } from "@/client/lib/relative-time";
import { rpcClient } from "@/client/rpc/client";
import { type ComputerTabGroups } from "@/shared/tab-groups-file";
import { useQuery } from "@tanstack/react-query";

import { GroupRowLines } from "./group-row-lines";
import { rowSidesOfFileGroup } from "./other-computers";
import { useShell } from "./shell-context";

/** A computer by the name its `device.json` gives it, or a stand-in while that has yet to sync. */
export function computerNameOf(computer: ComputerTabGroups): string {
  return computer.name ?? "Another computer";
}

/**
 * The tab groups the workspace's other computers have open, read again each
 * time `isShown` turns true, since a list another computer wrote can change
 * at any moment and nothing here hears of it.
 */
export function useTabGroupsOnOtherComputers(
  isShown: boolean,
): ComputerTabGroups[] {
  return (
    useQuery({
      ...rpcClient.window.tabGroupsOnOtherComputers.queryOptions(),
      enabled: isShown,
      staleTime: 0,
    }).data ?? []
  );
}

/**
 * Each other computer's open tab groups under its name and when it last
 * wrote them, each group as the sidebar's row draws it; a pick opens a copy
 * here (`openTabGroupCopy`).
 */
export function OtherComputersRows({
  computers,
  onPick,
}: {
  computers: readonly ComputerTabGroups[];
  /** Runs the pick, so the list it is in can close around it. */
  onPick: (open: () => void) => void;
}) {
  const shell = useShell();
  const now = Date.now();
  return computers.map((computer) => (
    <section className="flex shrink-0 flex-col" key={computer.device}>
      <p className="flex shrink-0 gap-2 px-2.5 pt-1 pb-1.5 text-[12px] font-medium text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {computerNameOf(computer)}
        </span>
        <span className="shrink-0 font-normal">
          {formatRelativeTime(new Date(computer.writtenAt), now)}
        </span>
      </p>
      <div className="flex flex-col gap-0.5">
        {computer.groups.map((group) => {
          const sides = rowSidesOfFileGroup(group);
          return sides ? (
            <button
              className="flex shrink-0 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.04] focus-visible:-outline-offset-2"
              key={group.id}
              onClick={() => {
                onPick(() => {
                  shell.openTabGroupCopy(group);
                });
              }}
              type="button"
            >
              <GroupRowLines
                chatTitles={shell.chatTitles}
                isOnScreen={false}
                name={group.name}
                sides={sides}
              />
            </button>
          ) : null;
        })}
      </div>
    </section>
  ));
}
