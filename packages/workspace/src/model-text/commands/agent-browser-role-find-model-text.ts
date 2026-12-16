/** Most names listed, so a page of links stays one line. */
const LISTED_NAMES = 5;

/** Longest a listed name is quoted, so a link with a paragraph of text stays short. */
const NAME_CHARS = 60;

/** What each `find` action did, for the line to say it was not done. */
const DONE: Record<string, string> = {
  check: "checked",
  click: "clicked",
  fill: "filled",
  hover: "hovered",
  text: "read",
};

/**
 * What `agent-browser find role` prints in place of agent-browser's error
 * when more than one element matched and nothing was done
 * (`strict-role-find.ts`): the `find` as given, the names of what matched,
 * and the one change that picks out one element, `advice`.
 */
export function ambiguousRoleFindModelText({
  advice,
  find,
  names,
}: {
  advice: "exact" | "name" | "ref";
  find: { action: string; exact: boolean; name?: string; role: string };
  names: string[];
}): string {
  const command = [
    "find role",
    find.role,
    ...(find.name === undefined ? [] : ["--name", JSON.stringify(find.name)]),
    ...(find.exact ? ["--exact"] : []),
  ].join(" ");
  const listed = names
    .slice(0, LISTED_NAMES)
    .map((name) =>
      name.trim() === ""
        ? "(no name)"
        : JSON.stringify(
            name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS)}…` : name,
          ),
    );
  const more = names.length > LISTED_NAMES ? ", …" : "";
  const ref = "take a fresh `snapshot -i` and act on a ref";
  const next =
    advice === "exact"
      ? `Add \`--exact\` to match the whole name, or ${ref}.`
      : advice === "name"
        ? `Add \`--name\` with one of these names, or ${ref}.`
        : `Take a fresh \`snapshot -i\` and act on a ref.`;
  return `\`${command}\` matched ${names.length} elements, so nothing was ${DONE[find.action] ?? "done"}: ${listed.join(", ")}${more}. ${next}\n`;
}
