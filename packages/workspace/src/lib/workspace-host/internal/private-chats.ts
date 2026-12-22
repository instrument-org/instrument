import { base } from "../../../rpc/base";
import { notServedYet } from "../not-served-yet";

/** Which chats are private, as main reads them from the host (P1-private-chats). */
export const privateChats = {
  /** The ids of the private chats: whole now, then again each time they change. */
  live: base.handler(notServedYet("privateChats.live")),
};
