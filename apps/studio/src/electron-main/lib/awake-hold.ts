import { powerSaveBlocker } from "electron";

import { type AgentReader } from "./follow-agent";

/** The power-save blocker held while anything is under way. */
let blocker: number | undefined;

function holdAwake(isUnderWay: boolean): void {
  if (isUnderWay && blocker === undefined) {
    blocker = powerSaveBlocker.start("prevent-app-suspension");
  } else if (!isUnderWay && blocker !== undefined) {
    powerSaveBlocker.stop(blocker);
    blocker = undefined;
  }
}

/**
 * Holds the computer awake while any chat works on it (`Chat.working`), or
 * a scheduled run is under way, which goes on a moment past its chat's
 * settling while how it ended is checked: not for a chat waiting on the
 * person, one another computer works on, or a program left running. Let go
 * as the last one settles, and as the host process they work in ends.
 *
 * The hold stops only the sleep that comes of nobody using the computer: its
 * screen still turns off, and closing the lid still puts it to sleep.
 */
export const awakeHoldReader: AgentReader = {
  ended: () => {
    holdAwake(false);
  },
  facts: ({ atWork, schedules }) => {
    holdAwake(atWork.chats.length > 0 || schedules.underWay.length > 0);
  },
  what: "the hold that keeps the computer awake",
};
