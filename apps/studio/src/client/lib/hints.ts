import { keptMembersAtom } from "@/client/lib/kept-state";
import { useAtom } from "jotai";

/** The hints the app shows once on this computer, each by its id. */
export type HintId = "sidebar-hidden";

/**
 * When each hint was shown, in ms since the epoch, by its id: kept in `view`
 * under a key each (`hints-seen.v1/<id>`), so a hint shown in one window is
 * seen in every window, and two windows marking different hints at once
 * don't undo each other. A value this build can't read still counts as seen.
 */
const hintsSeenAtom = keptMembersAtom<Readonly<Record<string, unknown>>>(
  () => "view",
  "hints-seen.v1",
  {
    join: (members) => Object.fromEntries(members),
    split: (seen) => new Map(Object.entries(seen)),
  },
);

/** Whether `id` was shown on this computer yet, and how to mark it shown. */
export function useHint(id: HintId) {
  const [seen, setSeen] = useAtom(hintsSeenAtom);
  return {
    isSeen: seen[id] !== undefined,
    markSeen: () => {
      setSeen((all) => ({ ...all, [id]: Date.now() }));
    },
  };
}
