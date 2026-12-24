import { APP_NAME } from "@instrument-org/shared";

/** What Help says of a reply Claude wrote without some of the chat. */
export function leftOutNotice(chat: string | undefined) {
  return {
    body: `One of its replies${chat ? ` in “${chat}”` : ""} was written without the whole chat, so check that reply before relying on it. A report helps the ${APP_NAME} team find out why.`,
    title: "Claude missed part of a chat",
  };
}
