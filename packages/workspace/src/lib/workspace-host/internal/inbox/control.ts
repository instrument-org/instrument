import { lookAgainAtBundledMacApps } from "../../../apps/mac-app";
import { setWorkspaceInFront } from "../../../in-front";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the app itself: which workspace is in front, and when to look again at the Mac apps. */
export const controlInbox = {
  /** Looks again where macOS stands on the bundled Mac apps, not waited for. */
  lookAgainAtBundledMacApps: (_message: object) => {
    void lookAgainAtBundledMacApps();
  },
  /** A window of the app came forward (`front`), or the last went behind. */
  setWorkspaceInFront: (message: { front: boolean }) => {
    setWorkspaceInFront(message.front);
  },
} satisfies InboxHandlers;
