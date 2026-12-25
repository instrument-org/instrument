const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** What a card names when it asks to send an app's saved key further. */
interface KeyToSend {
  /** The app, as the person knows it. */
  app: string;
  /** The further addresses, each an origin. */
  hosts: readonly string[];
  /** What the service calls its key; just a key where that is not known. */
  keyName?: string | undefined;
}

/** The hosts of some addresses, whole, in a sentence. */
export function hostsInWords(hosts: readonly string[]): string {
  return LIST.format(hosts.map((host) => URL.parse(host)?.host ?? host));
}

const keyInWords = ({ app, keyName = "key" }: KeyToSend) => `${app} ${keyName}`;

/** What a card asking for it alone is headed. */
export function sendKeyTitle(key: KeyToSend): string {
  return `${sendKeyRow(key)}?`;
}

/** The same as one row of a card asking for other things too. */
export function sendKeyRow(key: KeyToSend): string {
  return `Send your ${keyInWords(key)} to ${hostsInWords(key.hosts)}`;
}

/** What a card asking it for several apps, and nothing else, is headed. */
export const SEND_KEYS_TITLE = "Send your keys to new addresses?";

/** The line that stays in the chat once it is allowed. */
export function keyMayGoLine(key: KeyToSend): string {
  return `Your ${keyInWords(key)} can be sent to ${hostsInWords(key.hosts)}`;
}

/** That the app directory does not list some of the addresses asked for, by name where it lists the rest. */
export function unlistedAddressLine({
  app,
  hosts,
  unlisted,
}: {
  app: string;
  hosts: readonly string[];
  unlisted: readonly string[];
}): string | undefined {
  if (unlisted.length === 0) {
    return undefined;
  }
  const isOne = unlisted.length === 1;
  const which =
    unlisted.length < hosts.length
      ? hostsInWords(unlisted)
      : isOne
        ? "This address"
        : "These addresses";
  return `${which} ${isOne ? "isn’t" : "aren’t"} listed for ${app} in the app directory.`;
}
