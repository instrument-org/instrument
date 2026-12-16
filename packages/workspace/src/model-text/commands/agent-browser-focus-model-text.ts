/**
 * What `agent-browser` prints in place of keys or text it did not send to
 * whatever has focus, after a command of the same bash call that acted on
 * the page failed (`agent-browser-focus-guard.ts`). Both are invocations
 * from their subcommand on.
 */
export function focusUnknownSkipModelText({
  failed,
  skipped,
}: {
  failed: string;
  skipped: string;
}): string {
  return `Skipped \`${skipped}\`: \`${failed}\` failed earlier in this bash call, so focus may be in another field. Nothing was sent. Take a fresh \`snapshot -i\` and act on a ref: \`fill @eN …\`, \`type @eN …\`, or \`click @eN\` and then the keys.\n`;
}
