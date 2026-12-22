import {
  accountSignedIn,
  type MediaSession,
  videoProviderConnected,
} from "../../../chat/sign-in-wake";
import { noteConnection } from "../../../connection-drops";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the account, the providers and the network. */
export const settingsInbox = {
  /** The person signed in to Instrument (`accountSignedIn`). */
  accountSignedIn: (message: { forImage?: MediaSession }) => {
    accountSignedIn(message.forImage);
  },
  /** The app's network status changed at `at` (`noteConnection`). */
  noteConnection: (message: { at: number; connected: boolean }) => {
    noteConnection(message.connected, message.at);
  },
  /** The person connected a provider that makes videos (`videoProviderConnected`). */
  videoProviderConnected: (message: { forSession?: MediaSession }) => {
    videoProviderConnected(message.forSession);
  },
} satisfies InboxHandlers;
