import { accountSignedIn, type MediaSession } from "../../../chat/sign-in-wake";
import { noteConnection } from "../../../connection-drops";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the account and the network. */
export const settingsInbox = {
  /** The person signed in to Instrument (`accountSignedIn`). */
  accountSignedIn: (message: { forImage?: MediaSession }) => {
    accountSignedIn(message.forImage);
  },
  /** The app's network status changed at `at` (`noteConnection`). */
  noteConnection: (message: { at: number; connected: boolean }) => {
    noteConnection(message.connected, message.at);
  },
} satisfies InboxHandlers;
