import fs from "node:fs";
import path from "node:path";
import { group } from "radashi";

import { parseRecordFileName } from "../../records/file-names";
import { recordsIn, type RoundRecord } from "./simulated-computer";

/**
 * Whether a chat should be deleted, worked out from what a round saw rather
 * than by the app's own rule (`records/deletion.ts`): it should where it has
 * a delete, and every message of the person's and every put back in it was
 * in the files of some computer that deleted it.
 *
 * What a delete had read is known between two bounds, since a file can arrive
 * while one is written: at least what was there as the person asked, and at
 * most what was there once it was done.
 *
 * One thing may be wrong. A build that keeps no local copy (3.0.4 and before),
 * run on a computer after one that does, writes past the end of the log in the
 * workspace folder. Until this computer's copier can read that file, the app
 * gives its next line a number one of those has, so a delete elsewhere that
 * had read those counts the new line as read.
 */

/** A delete a round had a computer make. */
export interface NotedDelete {
  atLeast: ReadonlySet<string>;
  atMost: ReadonlySet<string>;
  /** The delete as `marksIn` names it. */
  mark: string;
}

/** What is wrong with how a computer has the chat, or nothing. */
export function deletionProblem({
  deletes,
  dir,
  isDeleted,
  purged,
  unarchives,
}: {
  deletes: readonly NotedDelete[];
  /** The chat's folder on the computer. */
  dir: string;
  /** Whether the app there has it as a deleted one. */
  isDeleted: boolean;
  /** The deletes some computer purged the chat with, as `marksIn` names them, which a copy that comes back can lack. */
  purged: ReadonlySet<string>;
  /** Each Unarchive the person chose, as `readsIn` names it: a put back writes such a line too. */
  unarchives: ReadonlySet<string>;
}):
  | undefined
  | {
      /** Whether the app sets it right the next time it starts. */
      endsAtLaunch?: true;
      isKnown: boolean;
      what: string;
    } {
  const marks = new Set([...marksIn(dir), ...purged]);
  const made = deletes.filter(({ mark }) => marks.has(mark));
  const keeps = [...readsIn(dir)];
  const newest = archivedIn(dir, true);
  const unread = (bound: "atLeast" | "atMost") =>
    keeps.filter(
      (each) =>
        !made.some((one) => one[bound].has(each)) &&
        (!each.startsWith("unarchived") ||
          // A later line can say the chat is archived in its place.
          (unarchives.has(each) && each === newest?.name)),
    );
  const hidden = unread("atMost");
  if (isDeleted && (made.length === 0 || hidden.length > 0)) {
    const sharing = sharingNumbers(dir);
    return {
      isKnown: made.length > 0 && hidden.every((each) => sharing.has(each)),
      what: `hides a chat with something no delete had read (${hidden.join(", ")})`,
    };
  }
  if (!isDeleted && made.length > 0 && unread("atLeast").length === 0) {
    return {
      isKnown: false,
      what: "lists a chat that was deleted with all of it read",
    };
  }
  if (isDeleted && newest?.value !== true) {
    return {
      endsAtLaunch: true,
      isKnown: false,
      what: "leaves a deleted chat unarchived for older builds",
    };
  }
  return undefined;
}

/**
 * What of a chat that is gone everywhere no delete had read, each as
 * `readsIn` names it, so the chat should be here. `archived` are the lines
 * that said it was archived or not, as they were written.
 */
export function unreadOfGone({
  archived,
  deletes,
  keeps,
}: {
  archived: readonly ArchivedLine[];
  deletes: readonly NotedDelete[];
  keeps: ReadonlySet<string>;
}): string[] {
  const [newest] = archived.toSorted((a, b) => b.at - a.at);
  return [...keeps].filter(
    (each) =>
      !deletes.some(({ atMost }) => atMost.has(each)) &&
      (!each.startsWith("unarchived") || each === newest?.name),
  );
}

/** The messages and put backs, as `readsIn` names them, on a line whose number another line has, in a copy of the same log. */
export function sharingNumbers(dir: string): Set<string> {
  const byNumber = group(
    recordsUnder(dir),
    ({ log, record }) => `${log} ${record.seq}`,
  );
  return new Set(
    Object.values(byNumber)
      .map((lines) => lines ?? [])
      .filter(
        (lines) =>
          new Set(lines.map(({ record }) => JSON.stringify(record))).size > 1,
      )
      .flatMap((lines) =>
        lines.flatMap(({ record, writer }) =>
          record.t === "putBack"
            ? [nameOf(record, writer)]
            : (record.message?.id ?? []),
        ),
      ),
  );
}

/** What in a chat keeps it listed until a delete has read it: the person's messages, the put backs, and an unarchive. */
export function readsIn(dir: string): Set<string> {
  return new Set(
    recordsUnder(dir).flatMap(({ record, writer }) => {
      if (record.message?.role === "user") {
        return [record.message.id];
      }
      if (record.t === "putBack") {
        return [nameOf(record, writer)];
      }
      return record.field === "archived" && record.value === false
        ? [nameOf(record, writer)]
        : [];
    }),
  );
}

/** The deletes and put backs in a chat's files, each by who made it and when. */
export function marksIn(dir: string): string[] {
  return recordsUnder(dir).flatMap(({ record, writer }) =>
    record.t === "delete" || record.t === "putBack"
      ? [nameOf(record, writer)]
      : [],
  );
}

/** A line that says a chat is archived, or that it is not. */
export interface ArchivedLine {
  at: number;
  name: string;
  value: boolean;
}

/** The newest `archived` line of a chat, as every build orders them; one a delete wrote only where asked for. */
export function archivedIn(
  dir: string,
  countsDeletes: boolean,
): ArchivedLine | undefined {
  const records = recordsUnder(dir);
  const [newest] = records
    .filter(({ record }) => record.field === "archived")
    .toSorted(
      ({ record: a }, { record: b }) =>
        Date.parse(b.at ?? "") - Date.parse(a.at ?? ""),
    );
  if (newest === undefined) {
    return undefined;
  }
  const { record, writer } = newest;
  const isOfDelete = records.some(
    ({ record: { archived, t } }) =>
      t === "delete" && archived?.wrote === true && archived.at === record.at,
  );
  return {
    at: Date.parse(record.at ?? ""),
    name: nameOf(record, writer),
    value: record.value === true && (countsDeletes || !isOfDelete),
  };
}

function nameOf({ at, field, t }: RoundRecord, writer: string): string {
  return `${field === "archived" ? "unarchived" : (t ?? "a line")} by ${writer} at ${at ?? "no time"}`;
}

/** The lines of a chat's files that readers take: each whole, with a number past every one before it. */
function recordsUnder(
  dir: string,
): { log: string; record: RoundRecord; writer: string }[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir).flatMap((name) => {
    const file = parseRecordFileName(name);
    if (file?.kind !== "log" && file?.kind !== "settings") {
      return [];
    }
    let last = -1;
    return recordsIn(path.join(dir, name)).flatMap((record) => {
      if (record.seq <= last) {
        return [];
      }
      last = record.seq;
      return [
        {
          log: file.kind === "log" ? file.stem : file.kind,
          record,
          writer: file.device,
        },
      ];
    });
  });
}
