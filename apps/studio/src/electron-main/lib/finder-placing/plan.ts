/**
 * Putting things into a folder from the Finder: a drop from outside the app
 * or a paste (copy), or a drag of the Finder's own rows (move). Planned here,
 * with no file system, from a snapshot of everything involved; carried out by
 * `execute.ts`, which only follows the plan, and journaled so one ⌘Z takes
 * all of it back.
 *
 * The types
 *
 * - `PlaceRequest`: the operation, the destination (its path and the identity
 *   of it and every folder above it), what is in it now, how its disk compares
 *   names, the sources in order (path, name, kind, identity, the folders above
 *   it, whether it is on the destination's disk), and the person's answer for
 *   each clash, by source path.
 * - `Clash`: a source whose name, compared the way the destination's disk
 *   compares names, is taken there: by an entry, or by an earlier source in
 *   the same request. `replaceable` says whether Replace may be answered.
 * - `Plan`: a refusal, when nothing may happen at all; otherwise one step per
 *   source, in order. A step skips the source (answered Skip, or already where
 *   it is going) or places it: how (a rename, for a move on one disk, or a
 *   copy, for a copy and for a move onto another disk, which copies as the
 *   Finder's own drag does and leaves the source where it is), the path it
 *   takes, the staging path a copy is written to first, and the entry it
 *   replaces. What undoes it is the journal entry the executor writes from
 *   the steps it carried out, since a copy's identity exists only once made.
 *
 * The invariants (each has a test in `execute.test.ts`)
 *
 * 1. Nothing that existed before is deleted. A replaced item's only
 *    destination is the Trash. The only things ever removed are staging
 *    copies this made itself, each a copy of something still at its own
 *    place, and only under its own prefix.
 * 2. What is replaced goes to the Trash only once what takes its place is
 *    complete: a copy is written to a staging path in the destination and
 *    measured against its source first; a moved item is whole where it is.
 * 3. Every write into place is exclusive: it fails rather than take a name
 *    something else took after the plan, and that failure stops the rest.
 *    On the Mac the disk checks and renames in one step; elsewhere the name
 *    is checked just before the rename (see `exclusive-rename.ts`).
 * 4. A failure before anything went to the Trash takes back the item in
 *    hand (its staging copy removed); after, nothing is taken out of the
 *    Trash and what is where is said. Either way the rest stop, and every
 *    original byte is at its own path, in the destination, or in the Trash.
 * 5. An operation that replaced anything cannot be undone: what went to the
 *    Trash stays there, and the toast shows where. One that replaced nothing
 *    is journaled as one entry, and its undo is all or nothing: every piece
 *    is checked first, every step is a rename taken back in reverse if a
 *    later one fails, and only then do the copies it took back go to the
 *    Trash.
 * 6. Links are moved and copied as links and never followed; replacing one
 *    trashes the link. A package (an app, a library) is one item.
 * 7. Whatever the answers, nothing goes into itself, nothing replaces one of
 *    the sources or a folder holding one, and a source already in the
 *    destination is never moved onto itself.
 *
 * Known gaps: ⌘Z reaches the journal from the Finder that is up, not from
 * any window; a copied folder does not carry its own extended attributes
 * (its Finder tags and color), since `fs.cp` makes folders afresh.
 */

import { type Identity } from "../file-journal";

/** What a thing is, as placing it cares: a package is a folder that is one item. */
export type ItemKind = "file" | "folder" | "link" | "package";

/** The person's answer for a clash. */
export type Answer = "keepBoth" | "replace" | "skip";

/** What a clash says of a thing beside its kind, as the disk gave it with the kind. */
type Facts = {
  /** When it was last changed, in ms. */
  modifiedAt?: number;
  /** A file's bytes; left out for anything else, whose own size says nothing of what is in it. */
  size?: number;
};

type PlaceSource = Facts & {
  /** Above it, nearest first: the folder it is in, then each folder above that. */
  above: readonly Identity[];
  identity: Identity;
  kind: ItemKind;
  name: string;
  /** Whether it is on the destination's disk, where moving it is a rename. */
  onDestinationDisk: boolean;
  path: string;
};

/** Something already in the destination. */
export type PlaceEntry = Facts & {
  identity: Identity;
  kind: ItemKind;
  name: string;
};

/** How the destination's disk tells names apart. */
export type NameRules = {
  /** "Notes.txt" and "notes.txt" are two names. Off on the Mac's and Windows' default disks. */
  caseSensitive: boolean;
  /** "é" composed and "é" decomposed are two names. Off on the Mac's disks. */
  unicodeSensitive: boolean;
};

export type PlaceRequest = {
  answers: Readonly<Record<string, Answer>>;
  /**
   * For each source answered Replace, what the person was shown as being in
   * the way, by identity: a Replace goes ahead only while that same thing
   * holds the name.
   */
  replacing?: Readonly<Record<string, Identity>>;
  /** What the system's file manager calls the `n`th copy of a stem beside it. */
  copyName: (stem: string, n: number) => string;
  /** The destination's entries as they are now. */
  entries: readonly PlaceEntry[];
  folder: {
    /** It, then each folder above it, nearest first. */
    chain: readonly Identity[];
    path: string;
  };
  /** Joins a folder and a name the way this system writes paths. */
  join: (folder: string, name: string) => string;
  names: NameRules;
  /** A copy into its own folder takes a number rather than the word for a copy. */
  numbersInPlace?: boolean;
  op: "copy" | "move";
  sources: readonly PlaceSource[];
  /** Unique to this request, so staging names never meet another's. */
  token: string;
};

export type Clash = Facts & {
  kind: ItemKind;
  name: string;
  path: string;
  /** Whether Replace may be answered: not for an earlier source, one of the sources, or a folder holding one. */
  replaceable: boolean;
  /** What it clashes with: what kind of thing, where it is, and which, for a Replace to name what it replaces. */
  with: Facts & {
    by: "entry" | "source";
    identity: Identity;
    kind: ItemKind;
    path: string;
  };
};

export type Step =
  | {
      kind: "skip";
      source: string;
      /**
       * Answered Skip; in the destination already under another name (a hard
       * link there), which is said; or dropped back on its own folder, which
       * is nothing to say.
       */
      why: "already-there" | "answered" | "in-place";
    }
  | {
      how: "copy" | "rename";
      itemKind: ItemKind;
      kind: "place";
      /** What it takes the place of, by where it is and what it is. */
      replaces: null | { identity: Identity; path: string };
      source: string;
      sourceIdentity: Identity;
      /** Where a copy is written and measured before it goes into place; null for a rename. */
      staging: null | string;
      to: string;
    };

export type Plan = { refusal: string } | { steps: Step[] };

/** A name as the destination's disk compares it. */
function nameKey(name: string, { caseSensitive, unicodeSensitive }: NameRules) {
  const composed = unicodeSensitive ? name : name.normalize("NFC");
  return caseSensitive ? composed : composed.toLowerCase();
}

export function sameIdentity(left: Identity, right: Identity) {
  return left.dev === right.dev && left.ino === right.ino;
}

/** A name split where a numbered or copied name goes in: before a file's extension, at a folder's end. */
function stemAndExtension(name: string, kind: ItemKind) {
  const dot = name.lastIndexOf(".");
  return kind === "folder" || dot <= 0
    ? { extension: "", stem: name }
    : { extension: name.slice(dot), stem: name.slice(0, dot) };
}

/**
 * Whether a source is already in the destination: in the folder itself, or
 * there under another name or spelling of its name (a hard link, or a name
 * the disk does not tell apart from it).
 */
const isAlreadyThere = (source: PlaceSource, request: PlaceRequest) => {
  const [inside] = source.above;
  const [folder] = request.folder.chain;
  return (
    (inside !== undefined &&
      folder !== undefined &&
      sameIdentity(inside, folder)) ||
    request.entries.some((entry) =>
      sameIdentity(entry.identity, source.identity),
    )
  );
};

/**
 * The sources whose names are taken in the destination, in order, for the
 * person to answer before anything is touched. One already in the
 * destination (`isAlreadyThere`) is not asked about: a move leaves it where
 * it is, and a copy of it takes the name the system gives a copy, as the
 * Finder does.
 */
export function clashesOf(request: PlaceRequest): Clash[] {
  const taken = new Map<string, Clash["with"]>();
  for (const entry of request.entries) {
    taken.set(nameKey(entry.name, request.names), {
      ...factsOf(entry),
      by: "entry",
      identity: entry.identity,
      kind: entry.kind,
      path: request.join(request.folder.path, entry.name),
    });
  }
  const clashes: Clash[] = [];
  for (const source of request.sources) {
    if (isAlreadyThere(source, request)) {
      continue;
    }
    const key = nameKey(source.name, request.names);
    const there = taken.get(key);
    if (there) {
      clashes.push({
        ...factsOf(source),
        kind: source.kind,
        name: source.name,
        path: source.path,
        replaceable:
          there.by === "entry" && !isGuarded(there.identity, request),
        with: there,
      });
    }
    taken.set(key, {
      ...factsOf(source),
      by: "source",
      identity: source.identity,
      kind: source.kind,
      path: source.path,
    });
  }
  return clashes;
}

function factsOf({ modifiedAt, size }: Facts): Facts {
  return {
    ...(modifiedAt !== undefined && { modifiedAt }),
    ...(size !== undefined && { size }),
  };
}

/** Whether something in the destination is one of the sources, or holds one. */
function isGuarded(identity: Identity, request: PlaceRequest) {
  return request.sources.some(
    (source) =>
      sameIdentity(source.identity, identity) ||
      source.above.some((folder) => sameIdentity(folder, identity)),
  );
}

export function planPlacing(request: PlaceRequest): Plan {
  const { answers, folder, names, op, sources } = request;
  for (const source of sources) {
    if (folder.chain.some((each) => sameIdentity(each, source.identity))) {
      return { refusal: `“${source.name}” can’t go into itself.` };
    }
  }
  const clashes = new Map(
    clashesOf(request).map((clash) => [clash.path, clash]),
  );
  for (const clash of clashes.values()) {
    const answer = answers[clash.path];
    if (answer === undefined) {
      return {
        refusal: `Something named “${clash.name}” is already there. Try again to choose what happens to it.`,
      };
    }
    const shown = request.replacing?.[clash.path];
    if (
      answer === "replace" &&
      clash.replaceable &&
      (!shown || !sameIdentity(shown, clash.with.identity))
    ) {
      return {
        refusal: `“${clash.name}” changed after you were asked about it, so nothing was done. Try again to choose what happens to it.`,
      };
    }
    if (answer === "replace" && !clash.replaceable) {
      return {
        refusal:
          clash.with.by === "source"
            ? `“${clash.name}” can’t replace another item you’re putting there.`
            : `“${clash.name}” can’t be replaced, since it is one of the items you’re putting there or holds one.`,
      };
    }
  }

  const entriesByKey = new Map(
    request.entries.map((entry) => [nameKey(entry.name, names), entry]),
  );
  const taken = new Set(entriesByKey.keys());
  const firstFree = (nameFor: (n: number) => string, from: number) => {
    for (let n = from; n < 10_000; n += 1) {
      const name = nameFor(n);
      if (!taken.has(nameKey(name, names))) {
        return name;
      }
    }
    throw new Error("No free name");
  };

  const steps: Step[] = sources.map((source, index): Step => {
    const { extension, stem } = stemAndExtension(source.name, source.kind);
    const inDestination = isAlreadyThere(source, request);
    if (inDestination && op === "move") {
      const [inside] = source.above;
      const [destination] = folder.chain;
      return {
        kind: "skip",
        source: source.path,
        why:
          inside && destination && sameIdentity(inside, destination)
            ? "in-place"
            : "already-there",
      };
    }
    const clash = inDestination ? undefined : clashes.get(source.path);
    const answer = clash ? answers[source.path] : undefined;
    if (answer === "skip") {
      return { kind: "skip", source: source.path, why: "answered" };
    }
    const replaced =
      answer === "replace"
        ? entriesByKey.get(nameKey(source.name, names))
        : undefined;
    const name = inDestination
      ? request.numbersInPlace
        ? firstFree((n) => `${stem} ${n.toString()}${extension}`, 2)
        : firstFree((n) => `${request.copyName(stem, n)}${extension}`, 1)
      : clash && !replaced
        ? firstFree((n) => `${stem} ${n.toString()}${extension}`, 2)
        : source.name;
    taken.add(nameKey(name, names));
    // A move onto another disk copies, as the Finder's own drag does.
    const how = op === "move" && source.onDestinationDisk ? "rename" : "copy";
    return {
      how,
      itemKind: source.kind,
      kind: "place",
      replaces: replaced
        ? {
            identity: replaced.identity,
            path: request.join(folder.path, replaced.name),
          }
        : null,
      source: source.path,
      sourceIdentity: source.identity,
      staging:
        how === "rename"
          ? null
          : request.join(
              folder.path,
              `${STAGING_PREFIX}${request.token}-${index.toString()}`,
            ),
      to: request.join(folder.path, name),
    };
  });
  return { steps };
}

/** How a staging copy's name starts, which is all that may ever be removed. */
export const STAGING_PREFIX = ".instrument-placing-";
