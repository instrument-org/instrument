import { parentPrefixOf, prefixesOf } from "./computer-folder-paths";
import { type combineListings } from "./use-listed-items";

type HeldListing = ReturnType<typeof combineListings>[number];

/**
 * What the listing of the folder above says of a held folder: that it names
 * it, that it does not, or that it has not been read yet. A disk that does
 * not tell letter case or Unicode forms apart reads a folder by a spelling it
 * no longer has, so a folder's own listing answering says nothing of whether
 * the folder is there by that name; only the folder above can.
 */
export type FolderStanding = "named" | "unnamed" | "unread";

/**
 * Each held prefix's standing, in the order held. The root is named; a
 * folder under one not named is not named either. A folder above that
 * refused its listing, or listed only its newest entries, cannot say, and
 * is taken at its word.
 */
export function folderStandings(
  prefixes: readonly string[],
  listings: readonly HeldListing[],
): FolderStanding[] {
  const indexOf = new Map(prefixes.map((prefix, index) => [prefix, index]));
  const known = new Map<string, FolderStanding>([["", "named"]]);
  const standingOf = (prefix: string): FolderStanding => {
    const seen = known.get(prefix);
    if (seen !== undefined) {
      return seen;
    }
    const parent = parentPrefixOf(prefix);
    const above = standingOf(parent);
    const listing = listings[indexOf.get(parent) ?? -1];
    const name = nameOfPrefix(prefix);
    const standing: FolderStanding =
      above !== "named"
        ? above
        : listing === undefined
          ? "unread"
          : listing.refusal !== undefined || listing.data?.truncated === true
            ? "named"
            : listing.data !== undefined
              ? listing.data.entries.some((entry) => entry.name === name)
                ? "named"
                : "unnamed"
              : listing.isError
                ? "unnamed"
                : "unread";
    known.set(prefix, standing);
    return standing;
  };
  return prefixes.map(standingOf);
}

/**
 * The first folder on `path` that the folder above no longer names, though
 * it still reads, with the one name above that spells it differently only in
 * letter case or Unicode form: the same folder, renamed that way on a disk
 * that does not tell them apart. Its new prefix is `to`.
 */
export function respelledFolder(
  path: string,
  prefixes: readonly string[],
  listings: readonly HeldListing[],
  standings: readonly FolderStanding[],
): { from: string; to: string } | undefined {
  for (const prefix of prefixesOf(path)) {
    const index = prefixes.indexOf(prefix);
    if (standings[index] !== "unnamed") {
      continue;
    }
    const above = listings[prefixes.indexOf(parentPrefixOf(prefix))]?.data;
    if (listings[index]?.data === undefined || above === undefined) {
      return undefined;
    }
    const name = folded(nameOfPrefix(prefix));
    const spellings = above.entries.filter(
      (entry) => entry.kind === "folder" && folded(entry.name) === name,
    );
    const [only] = spellings;
    return spellings.length === 1 && only !== undefined
      ? { from: prefix, to: `${parentPrefixOf(prefix)}${only.name}/` }
      : undefined;
  }
  return undefined;
}

/** A folder prefix's own name: `b` of `a/b/`. */
function nameOfPrefix(prefix: string) {
  return prefix.slice(parentPrefixOf(prefix).length).replace(/\/$/u, "");
}

/** A name as a disk that tells neither letter case nor Unicode forms apart compares it. */
function folded(name: string) {
  return name.normalize("NFC").toLowerCase();
}
