/**
 * The address a link in a PDF opens, if it is one a click may follow.
 * Anything else it can name, such as a script to run or a file on this
 * computer, is left alone.
 */
export function addressOf(uri: string): string | undefined {
  const address = uri.trim();
  if (/^(?:https?:\/\/|mailto:)/i.test(address)) {
    return address;
  }
  return /^www\./i.test(address) ? `http://${address}` : undefined;
}
