import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import { type RefObject, useEffect, useState } from "react";

import { boxAround, CoachMark } from "./coach-mark";
import { UpdateMemoriesPicture } from "./coach-pictures";

/** Whether this window has the mark this launch, kept while the panel that holds the row closes and opens. */
const isOursAtom = atom(false);

/**
 * The coach mark on the Update memories chat's row in the side panel, once
 * per person, the first time the row is in sight. It waits for the panel to be
 * open rather than opening it, and for a launch in which no introduction of
 * `UPGRADE_INTROS` is owed or was shown.
 */
export function UpdateMemoriesIntro({
  row,
}: {
  /** The chat's row, which the mark points at. */
  row: RefObject<HTMLElement | null>;
}) {
  const { dismiss, dismissals } = useDismissals();
  const isSetupUp = useIsSetupUp();
  const isOwed =
    dismissals !== undefined &&
    dismissals[dismissalKey.updateMemoriesIntro] === undefined;
  if (!isOwed || isSetupUp) {
    return null;
  }
  return (
    <Mark
      onDone={() => {
        dismiss(dismissalKey.updateMemoriesIntro);
      }}
      row={row}
    />
  );
}

function Mark({
  onDone,
  row,
}: {
  onDone: () => void;
  row: RefObject<HTMLElement | null>;
}) {
  const [isOurs, setIsOurs] = useAtom(isOursAtom);
  const isInSight = useIsInSight(row);
  const { data: due } = useQuery(
    rpcClient.upgradeIntros.live.due.experimental_liveOptions(),
  );
  const { mutate: claim } = useMutation(
    rpcClient.upgradeIntros.claimUpdateMemories.mutationOptions({
      onSuccess: setIsOurs,
    }),
  );
  // Asked again each time the row comes into sight and as what is owed
  // changes, since main says no while another introduction is owed.
  useEffect(() => {
    if (isInSight && !isOurs) {
      claim(undefined);
    }
  }, [claim, due, isInSight, isOurs]);
  if (!isOurs) {
    return null;
  }
  return (
    <CoachMark
      action={{ label: "Got it", onClick: onDone }}
      find={() => {
        const panel = row.current?.closest("[data-side-panel]");
        return row.current && panel
          ? boxAround([row.current], panel)
          : undefined;
      }}
      keepsCaret
      // Scrolled out of sight, it comes back with the row.
      onMissing={() => undefined}
      picture={<UpdateMemoriesPicture />}
      side="left"
      title="Memories now update every week"
    >
      {/* copy: neil */}
      Once a week, a scheduled chat in Instrument reads recent chats and saves
      your lasting preferences and facts as memories. You can pause it or change
      the schedule in the Update memories chat.
    </CoachMark>
  );
}

/** Whether any of the element shows on screen. */
function useIsInSight(element: RefObject<HTMLElement | null>): boolean {
  const [isInSight, setIsInSight] = useState(false);
  useEffect(() => {
    if (!element.current) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      setIsInSight(entries.at(-1)?.isIntersecting === true);
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return isInSight;
}
