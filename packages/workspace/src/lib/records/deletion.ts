import { type DeviceId } from "./device-id";
import { deviceOfStem } from "./file-names";
import { type FoldedSession } from "./fold";
import { type UnreadLine } from "./read-lines";

/**
 * Whether a chat is deleted, from what each `delete` in its own session says
 * its device had read (`read`). A chat is deleted while it has a `delete` and
 * every message of the person's and every `putBack` in its own session had
 * been read by some `delete`; what no delete had read keeps it listed. No
 * clock is compared, so a message or a put back that arrives late, from a
 * computer whose clock is hours off, still counts for what it is: something
 * the person who deleted the chat had not seen.
 *
 * A log's `continues` says nothing here. It passes on what other headers say
 * their writers had read (`ChatFold.continuesFor`), so it can name a message
 * still on its way to the computer that deletes.
 *
 * A purge of the chat on any computer (`purged-chats.ts`) counts as a delete,
 * since the one it carried out may be gone with the files.
 *
 * Older builds know neither record and show the chat under Archived, so an
 * Unarchive there is a put back: the standing `archived` line is false and
 * newer than every one the deletes name. That compares `at`, safely, since a
 * change is stamped after the value it replaces (`ChatRecords.setting`).
 *
 * Whatever this build cannot read of the session keeps the chat listed, since
 * a chat wrongly taken for deleted is one nobody can find.
 */

/** How far something had read: the last `seq` of each log, by stem. */
export type SeqsRead = Readonly<Record<string, number>>;

/** What a delete, or a purge counting as one, says it was made over. */
export interface MadeOver {
  /** When the standing `archived` line was made, where there was one. */
  archivedAt?: Date | undefined;
  /** When it was made, which a purge does not say. For sorting, and for knowing one made since the app launched; never for whether it stands. */
  at?: Date | undefined;
  read: SeqsRead;
}

/** What a chat's own session says of its being deleted, as its fold has it. */
export interface DeletionFacts {
  /** What the deletes in each of its logs had read, taken together, by stem, or none where it has none. */
  deletes?: Readonly<Record<string, MadeOver>>;
  /**
   * By log, the last `seq` in it that keeps the chat listed unless a delete
   * had read that far: a message of the person's, a put back, or a line this
   * build cannot read that may be either. Infinity for a log it cannot read.
   */
  keeps: SeqsRead;
  /** When the standing `archived` line was made, where it says not archived. */
  unarchivedAt?: Date;
}

/** Whether the chat is deleted, given every purge of it. */
export function isDeleted(
  { deletion }: Pick<FoldedSession, "deletion">,
  purges: readonly MadeOver[] = [],
): boolean {
  return (
    deletion !== undefined &&
    holds(deletion, [...deletesIn(deletion), ...purges])
  );
}

/**
 * Whether the deletes one device wrote had read everything that keeps the
 * chat listed, so the delete is that device's to carry out.
 */
export function isDeletedBy(
  { deletion }: Pick<FoldedSession, "deletion">,
  device: DeviceId,
): boolean {
  return (
    deletion !== undefined &&
    holds(
      deletion,
      deletesIn(deletion, (stem) => deviceOfStem(stem) === device),
    )
  );
}

/** What each log's deletes had read, of the logs `of` names. */
function deletesIn(
  { deletes = {} }: DeletionFacts,
  of: (stem: string) => boolean = () => true,
): MadeOver[] {
  return Object.entries(deletes).flatMap(([stem, over]) =>
    of(stem) ? [over] : [],
  );
}

/** Every delete in the session as one, which a purge that carries them out says it was made over. */
export function deletesTogether(
  deletion: DeletionFacts | undefined,
): MadeOver | undefined {
  const deletes = deletion ? deletesIn(deletion) : [];
  return deletes.length === 0 ? undefined : madeOverAll(deletes);
}

/**
 * When a deleted chat was deleted, by its newest `delete`, in ms: 0 where
 * only a purge says it was, and null for a chat that is not deleted.
 */
export function deletedAt(
  session: Pick<FoldedSession, "deletion">,
  purges: readonly MadeOver[] = [],
): null | number {
  return isDeleted(session, purges)
    ? (deletesTogether(session.deletion)?.at?.getTime() ?? 0)
    : null;
}

/**
 * Whether the purges alone had read everything that keeps a chat listed, so
 * a copy of it that turns up is one of what they removed. A copy that takes
 * a delete of its own as well is a deleted chat like any other.
 */
export function isPurged(
  { deletion }: Pick<FoldedSession, "deletion">,
  purges: readonly MadeOver[],
): boolean {
  return deletion !== undefined && holds(deletion, purges);
}

/**
 * Whether only its standing Unarchive keeps the chat from being deleted, so
 * archiving it would delete it unless a `putBack` is written first.
 */
export function isKeptByUnarchive(
  { deletion }: Pick<FoldedSession, "deletion">,
  purges: readonly MadeOver[],
): boolean {
  if (deletion === undefined || isDeleted({ deletion }, purges)) {
    return false;
  }
  const { unarchivedAt: _unarchivedAt, ...rest } = deletion;
  return isDeleted({ deletion: rest }, purges);
}

function holds(
  { keeps, unarchivedAt }: DeletionFacts,
  deletes: readonly MadeOver[],
): boolean {
  if (deletes.length === 0) {
    return false;
  }
  const { archivedAt, read } = madeOverAll(deletes);
  const isUnarchivedSince =
    unarchivedAt !== undefined &&
    (archivedAt === undefined || unarchivedAt > archivedAt);
  return (
    !isUnarchivedSince &&
    Object.entries(keeps).every(([stem, seq]) => seq <= (read[stem] ?? -1))
  );
}

/**
 * Several deletes as one that had read what any of them had. A log's records
 * are read in order, so the furthest any had read of it is what some delete
 * had read.
 */
export function madeOverAll(deletes: readonly MadeOver[]): MadeOver {
  const read: Record<string, number> = {};
  let archivedAt: Date | undefined;
  let at: Date | undefined;
  for (const each of deletes) {
    for (const [stem, seq] of Object.entries(each.read)) {
      read[stem] = Math.max(read[stem] ?? seq, seq);
    }
    archivedAt = later(archivedAt, each.archivedAt);
    at = later(at, each.at);
  }
  return { archivedAt, at, read };
}

function later(a: Date | undefined, b: Date | undefined): Date | undefined {
  return a === undefined || (b !== undefined && b > a) ? b : a;
}

/** What a `delete` in a log had read: the other logs as it says, and its own up to it. */
export function readByDelete(
  { read, seq }: { read: SeqsRead; seq: number },
  stem: string,
): SeqsRead {
  return { ...read, [stem]: seq - 1 };
}

/**
 * Whether a line this build cannot read may be a message of the person's or a
 * put back. A record of a type it does not know is neither, or a chat whose
 * last line is a newer build's could not be deleted here at all.
 */
export function mayKeepListed({ value }: Pick<UnreadLine, "value">): boolean {
  if (value.t !== "message") {
    return value.t === "putBack";
  }
  const { message } = value;
  const role =
    typeof message === "object" && message !== null && "role" in message
      ? message.role
      : undefined;
  return typeof role !== "string" || role === "user";
}
