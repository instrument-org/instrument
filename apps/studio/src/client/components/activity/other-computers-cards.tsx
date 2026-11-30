import { GroupRowLines } from "@/client/components/window/group-row-lines";
import { rowSidesOfFileGroup } from "@/client/components/window/other-computers";
import { computerNameOf } from "@/client/components/window/other-computers-rows";
import { ShellContext } from "@/client/components/window/shell-context";
import { formatRelativeTime } from "@/client/lib/relative-time";
import { type ComputerTabGroups } from "@/shared/tab-groups-file";
import { type ChatId } from "@instrument-org/workspace/client";
import { useContext } from "react";

const NO_TITLES = new Map<ChatId, string>();

/**
 * Each other computer's open tab groups as cards under its name and when it
 * last wrote them, as Recently closed shows the groups closed here; a press
 * opens a copy here and leaves the other computer's as it is.
 */
export function OtherComputersCards({
  computers,
}: {
  computers: readonly ComputerTabGroups[];
}) {
  const shell = useContext(ShellContext);
  const now = Date.now();
  return computers.map((computer) => (
    <section className="pb-5" key={computer.device}>
      <h2 className="flex gap-2 pb-2 text-[13px] font-medium">
        {computerNameOf(computer)}
        <span className="font-normal text-muted-foreground">
          {formatRelativeTime(new Date(computer.writtenAt), now)}
        </span>
      </h2>
      <div className="grid grid-cols-3 gap-2 @max-[560px]/list:grid-cols-2">
        {computer.groups.map((group) => {
          const sides = rowSidesOfFileGroup(group);
          return sides ? (
            <button
              className="flex min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-left hover:bg-accent"
              key={group.id}
              onClick={() => {
                shell?.openTabGroupCopy(group);
              }}
              type="button"
            >
              <GroupRowLines
                chatTitles={shell?.chatTitles ?? NO_TITLES}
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
