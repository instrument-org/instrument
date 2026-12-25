import { applyServedModelSettings } from "@instrument-org/ai-gateway";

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
  /**
   * The model settings our API served, which main used in its own copy
   * (`applyServedModelSettings`): the host uses them in its copy too.
   */
  applyServedModelSettings: (message: { document: unknown }) => {
    applyServedModelSettings(message.document);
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
