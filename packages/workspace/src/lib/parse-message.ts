import { OPENING_FENCE, splitFrontMatter } from "@instrument-org/shared";

const OPENING = new RegExp(`^${OPENING_FENCE}`);
import { parse as parseYaml } from "yaml";

import { AGENT_MESSAGE_LANGUAGE } from "../constants";
import { withAddressesWrittenOut } from "./message-links";

/**
 * What a message is for, which decides what the card offers: an email has a
 * subject and leads with a draft, a prompt starts a new chat (or, with a
 * `to`, is copied for another app's agent), anything else is copied or
 * shared. The agent's own words for a message ("WhatsApp message") are read
 * as the kind they end in, and otherwise as `other`.
 */
const MESSAGE_KINDS = [
  "email",
  "text",
  "chat",
  "post",
  "comment",
  "prompt",
  "other",
] as const;

/** Words to send to someone, as the agent wrote them. */
export interface MessageDraft {
  /**
   * What the card's buttons say, in the agent's words, the filled one first.
   * Empty when there is nothing to do but copy, and absent when the agent
   * left it to the kind (`messageActionsOf`).
   */
  actions?: string[];
  /** What the set of messages this one starts is called; see `together`. */
  title?: string;
  /**
   * What the buttons for the whole set say, the filled one first. Written on
   * the first of several messages, and what joins the ones straight after it
   * into one card (`messageSetsIn`).
   */
  together?: string[];
  body: string;
  /** What the agent calls it, where that is more than its kind: "WhatsApp message". */
  called?: string;
  kind: MessageKind;
  subject?: string;
  /** The account it goes from, as written: an address, a workspace, a handle. */
  from?: string;
  /** Every account it could go from, `from` first, where the agent listed several to pick from. */
  accounts?: string[];
  /** Who it goes to, as written: a name, an address, or both. */
  to?: string;
  /** Who an email is copied to, written as `to` is. */
  cc?: string;
  /** Who an email is copied to without the others seeing, written as `to` is. */
  bcc?: string;
  /** Where it goes, in the agent's words: "Slack", "LinkedIn", "Figma". */
  via?: string;
}

export type MessageKind = (typeof MESSAGE_KINDS)[number];

/**
 * A ```message fence in a reply, its body captured as `body`. It closes only
 * on a run of backticks at least as long as the one that opened it, as
 * Markdown's fences do, so a message opened with four can hold a code block.
 */
export const MESSAGE_FENCE = new RegExp(
  String.raw`^[ \t]*(?<fence>\x60{3,})[ \t]*${AGENT_MESSAGE_LANGUAGE}[ \t]*$(?<body>[\s\S]*?)^[ \t]*\k<fence>\x60*[ \t]*$`,
  "gmu",
);

/** The header fields a message reads, in front matter or as bare `key: value` lines. */
export const MESSAGE_FIELDS = [
  "message",
  "kind",
  // Read so an older reply's `sender: agent` stays out of the body.
  "sender",
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "via",
  "actions",
  "title",
  "together",
] as const;
type Field = (typeof MESSAGE_FIELDS)[number];
/** The fields that hold one line of text, as opposed to a list. */
type TextField = Exclude<Field, ListField>;
/** The fields that list buttons. */
const LIST_FIELDS = ["actions", "together"] as const;
type ListField = (typeof LIST_FIELDS)[number];
type Fields = Partial<Record<TextField, string>> &
  Partial<Record<ListField, string[]>> & { accounts?: string[] };

// A header line written without front matter's rules: `to: Sam`.
const HEADER_LINE = /^([a-z]+):(.*)$/i;

/**
 * Whether a Markdown file is a message rather than a document: its front
 * matter says `message:`. Other front matter is a document's own.
 */
export function isMessageDocument(source: string): boolean {
  const split = splitFrontMatter(source);
  return split.ok && readFrontMatter(split.block).message !== undefined;
}

/**
 * Reads a message: front matter (or bare `key: value` lines up to the first
 * blank one) and the body under it. The kind comes from `message:` (or
 * `kind:`); left out, a subject makes it an email and anything else is
 * `other`, which still copies.
 *
 * Tolerant on purpose, since a fence still streaming is half a message and a
 * model writes headers either way: an unclosed front matter is headers with
 * no body yet, and front matter that does not parse is read line by line.
 *
 * A link in the body of a message going where links have no label (a text, an
 * X post) is read with its address written out, so the card shows, copies and
 * sends the words as they will arrive.
 */
export function parseMessage(source: string): MessageDraft {
  const text = source.replaceAll("\r\n", "\n").replace(/^\n+/, "");
  const { body, fields } = splitHeaders(text);
  const subject = fields.subject;
  const written = fields.message ?? fields.kind;
  const kind = kindOf(written, subject);
  const showsAddresses =
    kind === "text" ||
    ADDRESSES_SHOW.test(`${fields.via ?? ""} ${written ?? ""}`);
  return {
    body: showsAddresses ? withAddressesWrittenOut(body.trim()) : body.trim(),
    kind,
    ...(written && !namedKind(written) ? { called: written } : {}),
    ...(fields.actions ? { actions: fields.actions } : {}),
    ...(subject ? { subject } : {}),
    ...(fields.from && !NO_ACCOUNT.test(fields.from)
      ? { from: fields.from }
      : {}),
    ...(fields.accounts ? { accounts: fields.accounts } : {}),
    ...(fields.to ? { to: fields.to } : {}),
    ...(fields.cc ? { cc: fields.cc } : {}),
    ...(fields.bcc ? { bcc: fields.bcc } : {}),
    ...(fields.via ? { via: fields.via } : {}),
    ...(fields.title ? { title: fields.title } : {}),
    ...(fields.together ? { together: fields.together } : {}),
  };
}

/** The apps whose messages can't put a link behind a word, as `via` or `message` names them. */
const ADDRESSES_SHOW =
  /\b(?:x|twitter|linkedin|instagram|facebook|messenger|threads|bluesky|whatsapp|signal|imessage|sms)\b/i;

/** What an email's buttons say when the agent named none: a draft first, since a send can't be taken back. */
const EMAIL_ACTIONS = ["Compose draft", "Send now"];

/** What a card's buttons say, the filled one first; empty for one that only copies. */
export function messageActionsOf(message: MessageDraft): string[] {
  return (
    message.actions ?? (message.kind === "email" ? EMAIL_ACTIONS : ["Send"])
  );
}

function isListField(key: string | undefined): key is ListField {
  return LIST_FIELDS.some((field) => field === key);
}

const TEXT_FIELD_NAMES: ReadonlySet<string> = new Set(
  MESSAGE_FIELDS.filter((field) => !isListField(field)),
);

function isTextField(key: string | undefined): key is TextField {
  return key !== undefined && TEXT_FIELD_NAMES.has(key);
}

// "Copy", "Copy post": what the card's own Copy does, with no agent.
const COPIES = /^copy(?: \w+)?$/i;

const LIST_ITEM = /^[ \t]*-[ \t]+(.*)$/;

function unquoted(label: string): string {
  const text = label.trim();
  return /^(["']).*\1$/.test(text) ? text.slice(1, -1).trim() : text;
}

/**
 * What a header lists under one of its fields: below it as `- ` lines, beside
 * it in brackets, or a single one beside it as it stands, since an item can
 * hold a comma ("Send Monday, 9 AM"). Read from the lines, since a subject
 * with a colon in it keeps the header around the list from parsing as YAML. A
 * repeated item is one.
 */
function readList(
  lines: readonly string[],
  field: Field,
): { beside: string; items: string[] } | undefined {
  const at = lines.findIndex((line) =>
    line.toLowerCase().startsWith(`${field}:`),
  );
  if (at === -1) {
    return undefined;
  }
  const beside = (lines[at] ?? "").slice(field.length + 1).trim();
  const labels: string[] = [];
  if (beside === "") {
    for (const line of lines.slice(at + 1)) {
      const item = LIST_ITEM.exec(line)?.[1];
      if (item === undefined) {
        break;
      }
      labels.push(item);
    }
  } else if (beside.startsWith("[")) {
    // A quoted label keeps its commas.
    labels.push(
      ...(beside
        .replace(/^\[|\]$/g, "")
        .match(/\s*(?:"[^"]*"|'[^']*'|[^,]+)/g) ?? []),
    );
  } else {
    labels.push(beside);
  }
  return {
    beside,
    items: [...new Set(labels.map(unquoted).filter(Boolean))],
  };
}

/**
 * The buttons under one of a header's list fields. One that only copies is the
 * card's own Copy. A list with nothing in it yet, as one still being written
 * is, is no list.
 */
function readButtons(
  lines: readonly string[],
  field: ListField,
): string[] | undefined {
  const list = readList(lines, field);
  return list && (list.items.length > 0 || list.beside.startsWith("["))
    ? list.items.filter((label) => !COPIES.test(label))
    : undefined;
}

/**
 * The accounts listed under `from:`, the first being the agent's choice.
 * Nothing where `from:` holds one value beside it, a placeholder in brackets
 * included, which is read as any other field is. Addresses on one line with
 * commas between are a list too.
 */
function readAccounts(
  lines: readonly string[],
): Pick<Fields, "accounts" | "from"> {
  const written = readList(lines, "from");
  const apart = written?.beside.split(",").map(unquoted) ?? [];
  const list =
    written &&
    !written.beside.startsWith("[") &&
    apart.length > 1 &&
    apart.every((each) => ADDRESS.test(each))
      ? { ...written, items: [...new Set(apart)] }
      : written;
  const [first, ...rest] = list?.items ?? [];
  if (!list || first === undefined) {
    return {};
  }
  if (rest.length > 0) {
    return { accounts: list.items, from: first };
  }
  return list.beside === "" ? { from: first } : {};
}

function kindOf(
  written: string | undefined,
  subject: string | undefined,
): MessageKind {
  const named = namedKind(written);
  if (named) {
    return named;
  }
  const last = /[a-z]+$/i.exec(written ?? "")?.[0].toLowerCase();
  const ending = last === undefined ? undefined : KIND_ENDINGS.get(last);
  return ending ?? (subject ? "email" : "other");
}

/** The kind a header names outright, however it is capitalized. */
function namedKind(written: string | undefined): MessageKind | undefined {
  const kind = written?.toLowerCase();
  return MESSAGE_KINDS.find((candidate) => candidate === kind);
}

/** The kind a message is by the last word of what the agent calls it. */
const KIND_ENDINGS: ReadonlyMap<string, MessageKind> = new Map([
  ["comment", "comment"],
  ["email", "email"],
  ["message", "chat"],
  ["post", "post"],
  ["text", "text"],
]);

// A value YAML reads differently from its text: quoted, a list, a map, a
// block, or empty with the value on the lines under it.
const YAML_VALUE = /^(?:["'[{|>]|$)/;

// An email address. In brackets with nothing else, a value is a list of one
// address; anything else alone in brackets, `to: [Landlord's name and email]`,
// is a placeholder for the person to fill in, kept as written.
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** A value that names no account: a word for none, or no word at all. */
const NO_ACCOUNT = /^(?:null|none|unknown|n\/a|[^\p{L}\p{N}]*)$/iu;

/** An account written as a map (`name:` and `address:`), as its one line. */
function accountOf(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (value === null || typeof value !== "object") {
    return "";
  }
  const parts = Object.values(value).map(accountOf).filter(Boolean);
  const address = parts.find((part) => ADDRESS.test(part));
  const name = parts.find((part) => part !== address);
  return address && name && !address.includes("<")
    ? `${name} <${address}>`
    : (address ?? name ?? "");
}

/** The accounts under `from:` where YAML reads them as maps, which their lines alone can't give. */
function accountMapsIn(value: unknown): Pick<Fields, "accounts" | "from"> {
  const values: unknown[] = Array.isArray(value) ? value : [value];
  if (!values.some((each) => each !== null && typeof each === "object")) {
    return {};
  }
  const [first, ...rest] = [...new Set(values.map(accountOf).filter(Boolean))];
  return {
    from: first ?? "",
    ...(first !== undefined && rest.length > 0
      ? { accounts: [first, ...rest] }
      : {}),
  };
}

/** Every list of buttons a header has. */
function readLists(lines: readonly string[]): Pick<Fields, ListField> {
  return Object.fromEntries(
    LIST_FIELDS.flatMap((field) => {
      const labels = readButtons(lines, field);
      return labels ? [[field, labels]] : [];
    }),
  );
}

/**
 * Front matter's fields. A plain value is its line's text as written, since
 * YAML would read `subject: Invoice #4521` as "Invoice" and a comment; only a
 * value in YAML's own syntax (quoted, a list) is taken from the parse.
 */
function readFrontMatter(yaml: string): Fields {
  const lines = yaml.split("\n");
  const fields: Fields = readLists(lines);
  const written: Partial<Record<TextField, string>> = {};
  for (const line of yaml.split("\n")) {
    const match = HEADER_LINE.exec(line);
    const key = match?.[1]?.toLowerCase();
    const value = (match?.[2] ?? "").trim();
    if (isTextField(key)) {
      written[key] = value;
      if (!YAML_VALUE.test(value)) {
        fields[key] = value;
      }
    }
  }
  Object.assign(fields, readAccounts(lines));
  let parsed: unknown;
  try {
    parsed = parseYaml(yaml);
  } catch {
    parsed = undefined;
  }
  if (parsed !== null && typeof parsed === "object") {
    for (const [key, value] of Object.entries(parsed)) {
      const field = key.toLowerCase();
      if (field === "from") {
        Object.assign(fields, accountMapsIn(value));
      }
      if (
        isTextField(field) &&
        fields[field] === undefined &&
        value !== null &&
        value !== undefined
      ) {
        const asWritten = written[field];
        fields[field] = !Array.isArray(value)
          ? String(value).trim()
          : asWritten?.startsWith("[") &&
              value.length === 1 &&
              !ADDRESS.test(String(value[0]))
            ? asWritten
            : value.map(String).join(", ");
      }
    }
    return fields;
  }
  // Front matter that does not parse is read line by line, quotes and all.
  for (const line of yaml.split("\n")) {
    const match = HEADER_LINE.exec(line);
    const key = match?.[1]?.toLowerCase();
    if (match && isTextField(key) && fields[key] === undefined) {
      fields[key] = (match[2] ?? "").trim();
    }
  }
  return fields;
}

function splitHeaders(text: string): {
  body: string;
  fields: Fields;
} {
  const split = splitFrontMatter(text);
  if (split.ok) {
    return { body: split.body, fields: readFrontMatter(split.block) };
  }
  // A message still being written has opened its front matter and not closed
  // it: every line after the fence is a header.
  if (split.reason === "unterminated") {
    return {
      body: "",
      fields: readFrontMatter(text.slice(OPENING.exec(text)?.[0].length)),
    };
  }

  const lines = text.split("\n");
  const texts: Partial<Record<TextField, string>> = {};
  let index = 0;
  let isInList = false;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (isInList && LIST_ITEM.test(line)) {
      continue;
    }
    const match = HEADER_LINE.exec(line);
    const key = match?.[1]?.toLowerCase();
    isInList =
      isListField(key) || (key === "from" && match?.[2]?.trim() === "");
    if (isInList) {
      continue;
    }
    if (!match || !isTextField(key)) {
      break;
    }
    texts[key] = (match[2] ?? "").trim();
  }
  const header = lines.slice(0, index);
  const fields: Fields = {
    ...texts,
    ...readLists(header),
    ...readAccounts(header),
  };
  // Headers end at a blank line; a first line that was not one is all body.
  if (index === 0) {
    return { body: text, fields };
  }
  return { body: lines.slice(index).join("\n"), fields };
}
