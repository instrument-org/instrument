import { notServedYet } from "../../not-served-yet";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of how it set itself up (H2-process-setup). */
export const hostSetupInbox = {
  /** The login shell answered: `path` is the PATH programs run with now (`programSearchPath`). */
  programSearchPath: (_message: { path: string }) => {
    notServedYet("inbox.programSearchPath")();
  },
} satisfies InboxHandlers;
