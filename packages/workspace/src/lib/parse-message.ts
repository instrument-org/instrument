import { OPENING_FENCE, splitFrontMatter } from "@instrument-org/shared";

const OPENING = new RegExp(`^${OPENING_FENCE}`);
import { parse as parseYaml } from "yaml";

import { AGENT_MESSAGE_LANGUAGE } from "../constants";

/**
 * What a message is for, which decides what the card offers: an email opens
 * in a mail app with its subject, a prompt starts a new chat (or, with a
 * `to`, is copied for another app's agent), anything else is copied or
 * shared. A build that does not know a kind reads it as `other`.
 */
export const MESSAGE_KINDS = [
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
  body: string;
  kind: MessageKind;
  /**
   * Who sends it: the user, unless the agent will send it itself (typing it
   * into a site, say), when the card only shows the words.
   */
  sender?: "agent";
  subject?: string;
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

const FIELDS = [
  "message",
  "kind",
  "sender",
  "to",
  "cc",
  "bcc",
  "subject",
  "via",
] as const;
type Field = (typeof FIELDS)[number];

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
 */
export function parseMessage(source: string): MessageDraft {
  const text = source.replaceAll("\r\n", "\n").replace(/^\n+/, "");
  const { body, fields } = splitHeaders(text);
  const subject = fields.subject;
  const sender = fields.sender?.toLowerCase() === "agent" ? "agent" : undefined;
  return {
    body: body.trim(),
    kind: kindOf(fields.message ?? fields.kind, subject),
    ...(sender ? { sender } : {}),
    ...(subject ? { subject } : {}),
    ...(fields.to ? { to: fields.to } : {}),
    ...(fields.cc ? { cc: fields.cc } : {}),
    ...(fields.bcc ? { bcc: fields.bcc } : {}),
    ...(fields.via ? { via: fields.via } : {}),
  };
}

const FIELD_NAMES: ReadonlySet<string> = new Set(FIELDS);

function isField(key: string | undefined): key is Field {
  return key !== undefined && FIELD_NAMES.has(key);
}

function kindOf(
  written: string | undefined,
  subject: string | undefined,
): MessageKind {
  const kind = written?.toLowerCase();
  const known = MESSAGE_KINDS.find((candidate) => candidate === kind);
  if (known) {
    return known;
  }
  return subject ? "email" : "other";
}

// A value YAML reads differently from its text: quoted, a list, a map, a
// block, or empty with the value on the lines under it.
const YAML_VALUE = /^(?:["'[{|>]|$)/;

// An email address. In brackets with nothing else, a value is a list of one
// address; anything else alone in brackets, `to: [Landlord's name and email]`,
// is a placeholder for the person to fill in, kept as written.
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/**
 * Front matter's fields. A plain value is its line's text as written, since
 * YAML would read `subject: Invoice #4521` as "Invoice" and a comment; only a
 * value in YAML's own syntax (quoted, a list) is taken from the parse.
 */
function readFrontMatter(yaml: string): Partial<Record<Field, string>> {
  const fields: Partial<Record<Field, string>> = {};
  const written: Partial<Record<Field, string>> = {};
  for (const line of yaml.split("\n")) {
    const match = HEADER_LINE.exec(line);
    const key = match?.[1]?.toLowerCase();
    const value = (match?.[2] ?? "").trim();
    if (isField(key)) {
      written[key] = value;
      if (!YAML_VALUE.test(value)) {
        fields[key] = value;
      }
    }
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(yaml);
  } catch {
    parsed = undefined;
  }
  if (parsed !== null && typeof parsed === "object") {
    for (const [key, value] of Object.entries(parsed)) {
      const field = key.toLowerCase();
      if (
        isField(field) &&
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
    if (match && isField(key) && fields[key] === undefined) {
      fields[key] = (match[2] ?? "").trim();
    }
  }
  return fields;
}

function splitHeaders(text: string): {
  body: string;
  fields: Partial<Record<Field, string>>;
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
  const fields: Partial<Record<Field, string>> = {};
  let index = 0;
  for (; index < lines.length; index += 1) {
    const match = HEADER_LINE.exec(lines[index] ?? "");
    const key = match?.[1]?.toLowerCase();
    if (!match || !isField(key)) {
      break;
    }
    fields[key] = (match[2] ?? "").trim();
  }
  // Headers end at a blank line; a first line that was not one is all body.
  if (index === 0) {
    return { body: text, fields };
  }
  return { body: lines.slice(index).join("\n"), fields };
}
