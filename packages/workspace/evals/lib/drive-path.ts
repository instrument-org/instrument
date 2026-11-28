/**
 * The stand-in drive folder a user's message names: one of `made`, the
 * folders this process's setups made, when the message holds it, else read
 * from the message, as `report` must, whose process ran no setup. Read from
 * the first `/` to `<marker>…/<folder>`, since the path can hold spaces.
 */
export function drivePathIn(
  text: string,
  {
    folder,
    made,
    marker,
  }: { folder: string; made: readonly string[]; marker: string },
): string {
  const named = made.find((drive) => drive !== "" && text.includes(drive));
  if (named !== undefined) {
    return named;
  }
  const escape = (literal: string) =>
    literal.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  const pattern = new RegExp(
    String.raw`(\/[^\n]*?${escape(marker)}[^\s/]+\/${escape(folder)})(?![^\s.,;:!?)'"])`,
    "u",
  );
  return pattern.exec(text)?.[1] ?? "";
}
