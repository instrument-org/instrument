import path from "node:path";
import { type DatabaseSync } from "node:sqlite";

import { foldText } from "@instrument-org/shared/name-match";

import { CALL_HISTORY_FOLDER } from "../permissions/ask-target";
import { APPLE_EPOCH, appleRange, isoWithOffset } from "./apple-dates";
import { handleKey, isHandleSpelling, sameHandle } from "./messages-people";
import {
  expandHome,
  openProtectedDatabase,
  tableColumns,
} from "./protected-database";
import { FolderRefused, ToolRefusal } from "./tool";

/**
 * Reading the Mac's call list, read-only: the Core Data database Phone shows
 * its calls from (FaceTime, on macOS 15 and earlier), with an iPhone's calls
 * where they sync to this Mac. Neither app has scripting, so the database is
 * the one way in, and macOS protects its folder.
 *
 * Apple documents none of it, so its columns are looked up at each read, and
 * what a column this Mac's database lacks would have told is said to be
 * missing rather than left out.
 */

/** Where macOS keeps the call list. */
export const CALL_HISTORY_DATABASE = `~/${CALL_HISTORY_FOLDER}/CallHistory.storedata`;

const CALLS = "ZCALLRECORD";

/** The columns read, each with what it tells of a call, to say when it is missing. */
const COLUMNS = {
  ZADDRESS: "the number",
  ZANSWERED: "whether it was answered",
  ZDURATION: "how long it was",
  ZNAME: "the name",
  ZORIGINATED: "whether it was incoming or outgoing",
  ZSERVICE_PROVIDER: "the service it was made on",
} as const;

type Column = keyof typeof COLUMNS;

/** The services a call is made on, by the id the list has for each. */
const SERVICES: Record<string, string> = {
  "com.apple.FaceTime": "FaceTime",
  "com.apple.Telephony": "Phone",
};

export interface Call {
  date: string;
  /** Null where this Mac's list doesn't say. */
  direction: "incoming" | "outgoing" | null;
  /** An incoming call that wasn't answered. */
  missed: boolean | null;
  name: null | string;
  /** The other side's phone number, or the email a FaceTime call used. */
  number: null | string;
  seconds: null | number;
  /** Phone, FaceTime, or the id of the app it was made in. */
  service: null | string;
}

/** A call with what the filters and the totals compare. */
interface ListedCall extends Call {
  /** In seconds since 2001. */
  at: number;
  /** One spelling of who the call was with, the same for every call with them. */
  person: string;
}

/** What the call list covers, so an answer can say what it is an answer about. */
export interface Coverage {
  calls: number;
  newest: null | string;
  oldest: null | string;
}

export interface CallSearch {
  direction?: "incoming" | "outgoing";
  from?: string;
  max_seconds?: number;
  min_seconds?: number;
  missed?: boolean;
  service?: string;
  to?: string;
  with?: string;
}

function openCallList(file: string): DatabaseSync {
  return openProtectedDatabase(file, {
    app: "Phone",
    missing:
      "This Mac has no call list: no call has been made here or synced from an iPhone.",
    name: "The call list",
    refused: () =>
      new FolderRefused(
        path.dirname(expandHome(file)),
        "macOS keeps Instrument out of the folder with this Mac's call list.",
      ),
    // Always there, so a list whose own table is missing isn't taken for one macOS refuses.
    table: "sqlite_master",
  });
}

/** SQL for a column's text, whose bytes an older macOS stores as a blob, or NULL where the database lacks it. */
const text = (columns: Set<string>, name: Column) =>
  columns.has(name) ? `nullif(CAST(${name} AS TEXT), '')` : "NULL";

const number = (columns: Set<string>, name: Column) =>
  columns.has(name) ? name : "NULL";

const numberOrNull = (value: unknown) =>
  typeof value === "number" ? value : null;

const textOrNull = (value: unknown) =>
  typeof value === "string" ? value.trim() || null : null;

/** Every call in the list, newest first, and which of its columns this Mac's list lacks. */
function readCalls(file: string): { calls: ListedCall[]; missing: Column[] } {
  const database = openCallList(file);
  try {
    const columns = tableColumns(database, CALLS);
    if (!columns.has("ZDATE")) {
      throw new ToolRefusal(
        "this version of macOS stores its call list in a way Instrument can't read yet. Tell the person; their calls are still in Phone, or in FaceTime on macOS 15 and earlier.",
      );
    }
    const rows = database
      .prepare(
        `SELECT ZDATE AS at,
          ${text(columns, "ZADDRESS")} AS number,
          ${number(columns, "ZANSWERED")} AS answered,
          ${number(columns, "ZDURATION")} AS seconds,
          ${text(columns, "ZNAME")} AS name,
          ${number(columns, "ZORIGINATED")} AS originated,
          ${text(columns, "ZSERVICE_PROVIDER")} AS service
        FROM ${CALLS} WHERE ZDATE IS NOT NULL ORDER BY ZDATE DESC`,
      )
      .all()
      .map((row) => ({
        answered: numberOrNull(row.answered),
        at: Number(row.at),
        name: textOrNull(row.name),
        number: textOrNull(row.number),
        originated: numberOrNull(row.originated),
        seconds: numberOrNull(row.seconds),
        service: textOrNull(row.service),
      }));
    const personOf = people(rows.flatMap((row) => row.number ?? []));
    // A person's number has a name on some of their calls and none on others.
    const names = new Map<string, string>();
    for (const row of rows) {
      const person = row.number === null ? undefined : personOf(row.number);
      if (person !== undefined && row.name !== null && !names.has(person)) {
        names.set(person, row.name);
      }
    }
    return {
      calls: rows.map((row) => {
        const person =
          row.number === null ? foldText(row.name ?? "") : personOf(row.number);
        const incoming = row.originated === null ? null : row.originated === 0;
        return {
          at: row.at,
          date: isoWithOffset(new Date((row.at + APPLE_EPOCH) * 1000)),
          direction:
            incoming === null ? null : incoming ? "incoming" : "outgoing",
          // An outgoing call is recorded as unanswered whether or not the
          // other side picked up, so only an incoming one can be missed.
          missed:
            incoming === null || (incoming && row.answered === null)
              ? null
              : incoming && row.answered === 0,
          name: row.name ?? names.get(person) ?? null,
          number: row.number,
          person,
          seconds: row.seconds === null ? null : Math.round(row.seconds),
          service:
            row.service === null
              ? null
              : (SERVICES[row.service] ?? row.service),
        };
      }),
      missing: (Object.keys(COLUMNS) as Column[]).filter(
        (name) => !columns.has(name),
      ),
    };
  } finally {
    database.close();
  }
}

/**
 * One key for each person among `numbers`, however each call spells theirs:
 * `(615) 555-0100` and `+1 615 555 0100` are one, under the longer.
 */
function people(numbers: string[]): (number: string) => string {
  const keys = [...new Set(numbers.map(handleKey))].toSorted(
    (a, b) => b.length - a.length,
  );
  const known = new Map<string, string>();
  const longest: string[] = [];
  for (const key of keys) {
    const same = longest.find((each) => sameHandle(each, key));
    known.set(key, same ?? key);
    if (same === undefined) {
      longest.push(key);
    }
  }
  return (dialed) => {
    const key = handleKey(dialed);
    return known.get(key) ?? key;
  };
}

/** The filter each column decides, so a list without the column refuses the filter rather than answering it wrong. */
const NEEDED: { columns: Column[]; filter: keyof CallSearch }[] = [
  { columns: ["ZORIGINATED"], filter: "direction" },
  { columns: ["ZDURATION"], filter: "max_seconds" },
  { columns: ["ZDURATION"], filter: "min_seconds" },
  { columns: ["ZORIGINATED", "ZANSWERED"], filter: "missed" },
  { columns: ["ZSERVICE_PROVIDER"], filter: "service" },
];

/** The calls that match, newest first, what the whole list covers, and what the agent has to know to read them right. */
function matching(
  file: string,
  search: CallSearch,
): { coverage: Coverage; found: ListedCall[]; notes: string[] } {
  const { calls, missing } = readCalls(file);
  for (const { columns, filter } of NEEDED) {
    const lacks = columns.find((column) => missing.includes(column));
    if (search[filter] !== undefined && lacks !== undefined) {
      throw new ToolRefusal(
        `this Mac's call list doesn't record ${COLUMNS[lacks]}, so ${filter} can't be used. Leave it out, and tell the person what you couldn't filter by.`,
      );
    }
  }
  const { from, to } = appleRange(search);
  if ((search.max_seconds ?? Infinity) < (search.min_seconds ?? 0)) {
    throw new ToolRefusal(
      "max_seconds is less than min_seconds, so no call can be that long.",
    );
  }
  const service = search.service && foldText(search.service);
  const inScope = calls.filter(
    (call) =>
      call.at >= from &&
      call.at < to &&
      (search.direction === undefined || call.direction === search.direction) &&
      (search.missed === undefined || call.missed === search.missed) &&
      (search.min_seconds === undefined ||
        (call.seconds ?? 0) >= search.min_seconds) &&
      (search.max_seconds === undefined ||
        (call.seconds ?? 0) <= search.max_seconds) &&
      (!service || foldText(call.service ?? "").includes(service)),
  );
  const notes: string[] = [];
  const oldest = calls.at(-1);
  if (oldest !== undefined && from < oldest.at && search.from !== undefined) {
    notes.push(
      `The list on this Mac only goes back to ${oldest.date}, so calls before that aren't in this answer.`,
    );
  }
  if (missing.length > 0) {
    notes.push(
      `This Mac's call list doesn't record ${missing.map((column) => COLUMNS[column]).join(", ")}, so that is null for every call.`,
    );
  }
  let found = inScope;
  if (search.with !== undefined) {
    const named = search.with;
    if (isHandleSpelling(named)) {
      const key = handleKey(named);
      found = inScope.filter(
        (call) => call.number !== null && sameHandle(call.person, key),
      );
    } else {
      const words = foldText(named).split(/\s+/).filter(Boolean);
      found = inScope.filter((call) => {
        const name = foldText(call.name ?? "");
        return words.every((word) => name.includes(word));
      });
      const unnamed = inScope.filter(
        (call) => call.name === null && call.number !== null,
      ).length;
      if (unnamed > 0) {
        notes.push(
          `${unnamed} more ${unnamed === 1 ? "call has" : "calls have"} a number and no name, so ${named} could be among them. Where the Contacts app is connected, search_contacts in apple-contacts gives their numbers, to pass as \`with\`.`,
        );
      }
    }
  }
  return {
    coverage: {
      calls: calls.length,
      newest: calls[0]?.date ?? null,
      oldest: oldest?.date ?? null,
    },
    found,
    notes,
  };
}

/** The calls that match, newest first. */
export function findCalls(
  file: string,
  search: CallSearch,
): { calls: Call[]; coverage: Coverage; notes: string[] } {
  const { coverage, found, notes } = matching(file, search);
  return {
    calls: found.map(({ at: _at, person: _person, ...call }) => call),
    coverage,
    notes,
  };
}

/** What calls can be totaled by. */
type TotalBy = "day" | "hour" | "month" | "person" | "service" | "weekday";

export interface Totals {
  calls: number;
  incoming: number;
  missed: number;
  outgoing: number;
  /** Every call's length together. */
  seconds: number;
}

export interface Group extends Totals {
  /** What the calls share: a person's name or number, a day, a weekday. */
  group: string;
  /** With `person`, their number. */
  number?: null | string;
}

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function totalsOf(calls: ListedCall[]): Totals {
  const count = (is: (call: ListedCall) => boolean) => calls.filter(is).length;
  return {
    calls: calls.length,
    incoming: count((call) => call.direction === "incoming"),
    missed: count((call) => call.missed === true),
    outgoing: count((call) => call.direction === "outgoing"),
    seconds: calls.reduce((sum, call) => sum + (call.seconds ?? 0), 0),
  };
}

/** What a call is grouped under, in the Mac's own time zone. */
function groupOf(call: ListedCall, by: TotalBy): string {
  switch (by) {
    case "day": {
      return call.date.slice(0, 10);
    }
    case "hour": {
      return `${call.date.slice(11, 13)}:00`;
    }
    case "month": {
      return call.date.slice(0, 7);
    }
    case "person": {
      return call.person;
    }
    case "service": {
      return call.service ?? "unknown";
    }
    case "weekday": {
      const day = new Date((call.at + APPLE_EPOCH) * 1000).getDay();
      return WEEKDAYS[(day + 6) % 7] ?? "";
    }
  }
}

/** The matching calls counted and their lengths added up, together and by group. */
export function totalCalls(
  file: string,
  { by, ...search }: CallSearch & { by?: TotalBy },
): { coverage: Coverage; groups: Group[]; notes: string[]; total: Totals } {
  const { coverage, found, notes } = matching(file, search);
  const grouped = new Map<string, ListedCall[]>();
  if (by !== undefined) {
    for (const call of found) {
      const group = groupOf(call, by);
      grouped.set(group, [...(grouped.get(group) ?? []), call]);
    }
  }
  const groups = [...grouped].map(([group, calls]): Group => {
    const [latest] = calls;
    return by === "person"
      ? {
          group: latest?.name ?? latest?.number ?? "unknown",
          number: latest?.number ?? null,
          ...totalsOf(calls),
        }
      : { group, ...totalsOf(calls) };
  });
  return {
    coverage,
    groups:
      by === "weekday"
        ? groups.toSorted(
            (a, b) => WEEKDAYS.indexOf(a.group) - WEEKDAYS.indexOf(b.group),
          )
        : by === "hour"
          ? groups.toSorted((a, b) => a.group.localeCompare(b.group))
          : by === "person" || by === "service"
            ? groups.toSorted((a, b) => b.calls - a.calls)
            : groups,
    notes,
    total: totalsOf(found),
  };
}
