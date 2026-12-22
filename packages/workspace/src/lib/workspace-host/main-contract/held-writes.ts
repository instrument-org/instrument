import { type MainState } from "../main-state";

/**
 * A write the host made to its copy of main's state: the fields it
 * changes, from the state it is read over.
 */
type HeldWrite = (state: MainState) => Partial<MainState>;

/**
 * The host's copy of main's state with the host's own writes held over it
 * (`hold`), each until main has applied the notice it stands for. Main
 * pushes what the notice changed before it answers the notice's batch
 * (`stampInboxSeq`), so from then on what main `sent` is the whole of it,
 * and a write main's state did not take (a page already gone, a notice
 * that failed) is read no more.
 */
export function heldWrites(sent: { current(): MainState }): {
  hold: (write: HeldWrite, applied: Promise<void>) => void;
  state: { current(): MainState };
} {
  const held = new Set<{ write: HeldWrite }>();
  return {
    hold: (write, applied) => {
      const holding = { write };
      held.add(holding);
      const release = () => {
        held.delete(holding);
      };
      applied.then(release, release);
    },
    state: {
      current: () => {
        let state = sent.current();
        // In the order the host wrote them, each over main's latest push.
        for (const { write } of held) {
          state = { ...state, ...write(state) };
        }
        return state;
      },
    },
  };
}
