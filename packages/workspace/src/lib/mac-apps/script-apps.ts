import { z } from "zod";

import {
  listArgs,
  localIso,
  noteHtml,
  parseRecords,
  parseRecordWithText,
  withFailed,
} from "./records";
import { type MacAppBackend } from "./backend";
import { type History, type SentStatus } from "./messages-history";
import { isHandleSpelling, readPeople } from "./messages-people";
import { MAIL_SCRIPTS, MESSAGES_SCRIPTS, NOTES_SCRIPTS } from "./scripts";
import {
  defineTool,
  type MacAppDefinition,
  runScript,
  type ToolContext,
  ToolRefusal,
} from "./tool";

const DEFAULT_LIMIT = 20;

/** The places a search couldn't read, which the answer names so the agent says it is partial. */
const Unsearched = z.array(z.string()).optional();

/**
 * A search's answer, and where some places failed, their names under
 * `unsearched` and a line saying the answer is partial.
 */
function searchAnswer<T extends Record<string, unknown>>(
  found: T,
  failed: string[],
  what: string,
): { structured: T & { unsearched?: string[] }; text: string } {
  const structured = {
    ...found,
    ...(failed.length > 0 && { unsearched: failed }),
  };
  const text = JSON.stringify(structured, null, 2);
  return {
    structured,
    text:
      failed.length > 0
        ? `${text}\n\nThese ${what} failed to answer, so this may be missing results: ${failed.join(", ")}. Say so, or search them again on their own.`
        : text,
  };
}

const Limit = z
  .int()
  .positive()
  .optional()
  .meta({ description: `At most this many, ${DEFAULT_LIMIT} by default.` });

// Mail

const MailAccount = z.string().min(1).optional().meta({
  description:
    "One account by its name, as list_accounts prints it, or On My Mac for the mailboxes on this Mac alone.",
});

const Mailbox = z.string().min(1).optional().meta({
  description:
    "One mailbox of that account, as list_mailboxes prints it; it goes with account.",
});

const MessageSchema = z.object({
  account: z.string(),
  date: z.string().nullable(),
  flagged: z.boolean(),
  from: z.string(),
  id: z.string(),
  link: z.string().nullable(),
  mailbox: z.string(),
  read: z.boolean(),
  subject: z.string(),
});

type Message = z.output<typeof MessageSchema>;

/** How many fields the scripts' `messageLine` writes. */
const MESSAGE_FIELDS = 9;

/**
 * One message as the scripts' `messageLine` writes it. Its id is its
 * Message-ID, which names it in every mailbox Mail shows it in, or for one
 * without, Mail's own number for it.
 */
function messageOf(fields: string[]): Message {
  const [number, account, mailbox, date, from, subject, read, flagged, rfcId] =
    fields;
  const messageId = (rfcId ?? "").replace(/^<(.*)>$/, "$1");
  return {
    account: account ?? "",
    date: localIso(date ?? ""),
    flagged: flagged === "true",
    from: from ?? "",
    id: messageId || (number ?? ""),
    link: messageId ? `message://%3C${encodeURIComponent(messageId)}%3E` : null,
    mailbox: mailbox ?? "",
    read: read === "true",
    subject: subject ?? "",
  };
}

/**
 * A message's id as Mail's scripts find it: Mail's own number for it, or
 * its Message-ID, the other one empty.
 */
function idArgs(id: string): [string, string] {
  return /^\d+$/.test(id) ? [id, ""] : ["", id.replace(/^<(.*)>$/, "$1")];
}

const MessageId = z.string().min(1).meta({
  description:
    "The message's id, as list_messages or search_messages printed it.",
});

/**
 * Messages newest first, at most `limit` of them, each once: Gmail shows
 * one message in every mailbox it has a label for, all under its one
 * Message-ID. Mail's own number is unique only in its mailbox, so a message
 * going by that is never taken for another.
 */
function messagesOf(output: string, limit: number): Message[] {
  const seen = new Set<string>();
  return parseRecords(output)
    .map(messageOf)
    .filter(({ id, link }) => {
      if (link === null) {
        return true;
      }
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    })
    .toSorted((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, limit);
}

/** The account and mailbox given, refused where a mailbox is named without its account. */
function placeOf(input: { account?: string; mailbox?: string }) {
  const account = input.account ?? "";
  const mailbox = input.mailbox ?? "";
  if (mailbox && !account) {
    throw new ToolRefusal(
      "mailbox goes with account, since accounts share mailbox names. list_mailboxes lists each account's.",
    );
  }
  return { account, mailbox };
}

/** What Mail's scripts' own errors mean, for the account and mailbox a call named. */
function mailPlaceErrors({
  account,
  mailbox,
}: {
  account: string;
  mailbox: string;
}): Record<number, string | ((said: string) => string)> {
  return {
    9001: `Mail has no account named "${account}". list_accounts lists them.`,
    9002: mailbox
      ? `"${account}" has no mailbox named "${mailbox}". list_mailboxes with that account lists them.`
      : `Mail can't find "${account}"'s inbox. list_mailboxes with that account lists its mailboxes; pass the inbox as mailbox.`,
    9007: (said) =>
      `more than one mailbox has that name: ${said.split("\u001f").join(", ")}. Pass the one you mean by its path.`,
  };
}

/** Where a call looked for a message it could not find, said for the agent. */
function messageNotFound(
  id: string,
  place: { account: string; mailbox: string },
) {
  const where = place.mailbox
    ? ` in ${place.account}'s ${place.mailbox}`
    : place.account
      ? ` in ${place.account}`
      : "";
  return `no message has the id "${id}"${where}. Ids come from list_messages and search_messages.`;
}

/** Mail's flag colors, in the order of its flag index. */
const FLAG_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "gray",
] as const;

const ComposeInput = {
  attachments: z.array(z.string().min(1)).optional().meta({
    description: "Files to attach, by their full paths.",
  }),
  bcc: z.array(z.string().min(1)).optional(),
  body: z.string().optional(),
  cc: z.array(z.string().min(1)).optional(),
  from: z.string().min(1).optional().meta({
    description: "Send from the account that has this address.",
  }),
  subject: z.string().optional(),
};

/** The address in `Name <address>`, or the whole of what was given. */
function addressIn(from: string): string {
  return /<([^>]+)>/.exec(from)?.[1] ?? from;
}

/** A new message in Mail, opened for the person or sent now. */
async function compose(
  mode: "draft" | "send",
  input: {
    attachments?: string[];
    bcc?: string[];
    body?: string;
    cc?: string[];
    from?: string;
    subject?: string;
    to?: string[];
  },
  context: ToolContext,
) {
  const to = input.to ?? [];
  const files = input.attachments ?? [];
  const text = (input.body ?? "").replace(/[\r\n]+$/, "");
  if (mode === "send" && text.trim() === "" && files.length === 0) {
    throw new ToolRefusal("send_message needs a body or an attachment.");
  }
  const subject = input.subject ?? "";
  await runScript(
    context,
    MAIL_SCRIPTS.compose,
    [
      mode,
      subject,
      // Mail puts each file after the message's last paragraph, which an
      // empty message lacks.
      files.length > 0 ? `${text}\n` : text,
      input.from ?? "",
      addressIn(input.from ?? ""),
      ...listArgs(to),
      ...listArgs(input.cc ?? []),
      ...listArgs(input.bcc ?? []),
      ...listArgs(files),
    ],
    {
      9004: "Mail has no account to send from on this Mac. The person adds one in Mail's settings.",
      9006: `no account in Mail has the address ${addressIn(input.from ?? "")}. list_accounts lists each account's addresses.`,
    },
  );
  const titled = subject ? ` "${subject}"` : "";
  const toWhom = to.length > 0 ? ` to ${to.join(", ")}` : "";
  // Mail sends in the background and tells the person itself when a
  // message can't go out.
  return {
    structured: { sent: mode === "send", subject, to },
    text:
      mode === "send"
        ? `Mail is sending${titled || " it"}${toWhom}.`
        : `Opened a new message${titled}${toWhom} in Mail for the person to look over and send.`,
  };
}

export const MAIL_APP: MacAppDefinition = {
  about:
    "Mail on this Mac, with every account added to it, Gmail and Exchange ones included. It can't save a message's attachments.",
  bundleId: "com.apple.mail",
  name: "Mail",
  server: "apple-mail",
  through: "script",
  tools: [
    defineTool({
      description:
        "Every account added to Mail, with its addresses and whether it is on.",
      input: {},
      name: "list_accounts",
      output: {
        accounts: z.array(
          z.object({
            account: z.string(),
            emails: z.array(z.string()),
            enabled: z.boolean(),
          }),
        ),
      },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          accounts: parseRecords(
            await runScript(context, MAIL_SCRIPTS.accounts, []),
          ).map(([account, emails, enabled]) => ({
            account: account ?? "",
            emails: (emails ?? "").split(",").filter(Boolean),
            enabled: enabled === "true",
          })),
        },
      }),
    }),
    defineTool({
      description:
        "The mailboxes of every account that is on, or of one, with how many messages in each are unread.",
      input: { account: MailAccount },
      name: "list_mailboxes",
      output: {
        mailboxes: z.array(
          z.object({
            account: z.string(),
            mailbox: z.string(),
            unread: z.number(),
          }),
        ),
      },
      readOnly: true,
      run: async (input, context) => {
        const account = input.account ?? "";
        const output = await runScript(
          context,
          MAIL_SCRIPTS.mailboxes,
          [account],
          mailPlaceErrors({ account, mailbox: "" }),
        );
        return {
          structured: {
            mailboxes: parseRecords(output).map(([name, mailbox, unread]) => ({
              account: name ?? "",
              mailbox: mailbox ?? "",
              unread: Number(unread),
            })),
          },
        };
      },
    }),
    defineTool({
      description:
        "The newest messages: from every account's inbox, from one account's with account, or from the mailbox named, which goes with account.",
      input: {
        account: MailAccount,
        limit: Limit,
        mailbox: Mailbox,
        unread: z
          .boolean()
          .optional()
          .meta({ description: "Only the unread ones." }),
      },
      name: "list_messages",
      output: { messages: z.array(MessageSchema) },
      readOnly: true,
      run: async (input, context) => {
        const place = placeOf(input);
        const limit = input.limit ?? DEFAULT_LIMIT;
        const output = await runScript(
          context,
          MAIL_SCRIPTS.list,
          [
            place.account,
            place.mailbox,
            input.unread ? "1" : "",
            String(limit),
          ],
          mailPlaceErrors(place),
        );
        return { structured: { messages: messagesOf(output, limit) } };
      },
    }),
    defineTool({
      description:
        "Messages whose subject or sender holds the words, as one phrase, newest first: from every mailbox unless account or mailbox narrows it, and the more mailboxes, the longer it takes.",
      input: {
        account: MailAccount,
        limit: Limit,
        mailbox: Mailbox,
        query: z.string().trim().min(1),
      },
      name: "search_messages",
      output: { messages: z.array(MessageSchema), unsearched: Unsearched },
      readOnly: true,
      run: async (input, context) => {
        const place = placeOf(input);
        const limit = input.limit ?? DEFAULT_LIMIT;
        const { failed, records } = withFailed(
          await runScript(
            context,
            MAIL_SCRIPTS.search,
            [input.query, place.account, place.mailbox, String(limit)],
            mailPlaceErrors(place),
          ),
        );
        return searchAnswer(
          { messages: messagesOf(records, limit) },
          failed,
          "mailboxes",
        );
      },
    }),
    defineTool({
      description:
        "One message whole: who it is from and to, when it came, the names of its attachments, and its text. Passing the account and mailbox list_messages or search_messages printed finds it faster.",
      input: {
        account: MailAccount,
        id: MessageId,
        mailbox: Mailbox,
      },
      name: "read_message",
      output: {
        message: MessageSchema.extend({
          attachments: z.array(z.string()),
          cc: z.string(),
          text: z.string(),
          to: z.string(),
        }),
      },
      readOnly: true,
      run: async (input, context) => {
        const place = placeOf(input);
        const output = await runScript(
          context,
          MAIL_SCRIPTS.read,
          [...idArgs(input.id), place.account, place.mailbox],
          { ...mailPlaceErrors(place), 9003: messageNotFound(input.id, place) },
        );
        const fields = parseRecordWithText(output, MESSAGE_FIELDS + 4);
        const message = messageOf(fields);
        const [to = "", cc = "", attachments = "", text = ""] =
          fields.slice(MESSAGE_FIELDS);
        // A name can have ", " in it, so the script puts GS between them.
        const attachmentNames = attachments ? attachments.split("\u001d") : [];
        return {
          structured: {
            message: {
              ...message,
              attachments: attachmentNames,
              cc,
              text,
              to,
            },
          },
          text: [
            `From: ${message.from}`,
            `To: ${to}`,
            ...(cc ? [`Cc: ${cc}`] : []),
            `Date: ${message.date ?? ""}`,
            `Subject: ${message.subject}`,
            `Mailbox: ${message.account ? `${message.account} › ` : ""}${message.mailbox}`,
            ...(attachmentNames.length > 0
              ? [`Attachments: ${attachmentNames.join(", ")}`]
              : []),
            "",
            text,
          ].join("\n"),
        };
      },
    }),
    defineTool({
      description:
        "Open a new message in Mail with all of this filled in, for the person to look over and send themselves.",
      files: ["attachments"],
      input: { ...ComposeInput, to: z.array(z.string().min(1)).optional() },
      name: "draft_message",
      output: {
        sent: z.boolean(),
        subject: z.string(),
        to: z.array(z.string()),
      },
      readOnly: false,
      run: (input, context) => compose("draft", input, context),
    }),
    defineTool({
      description:
        "Send a message now. Send only what the person asked you to send, worded as they saw it.",
      files: ["attachments"],
      input: { ...ComposeInput, to: z.array(z.string().min(1)).min(1) },
      name: "send_message",
      output: {
        sent: z.boolean(),
        subject: z.string(),
        to: z.array(z.string()),
      },
      readOnly: false,
      run: (input, context) => compose("send", input, context),
    }),
    defineTool({
      description:
        "Move a message to another mailbox of its own account, such as Archive or Trash. account and mailbox say where it is now, as list_messages printed them.",
      input: {
        account: MailAccount,
        id: MessageId,
        mailbox: Mailbox,
        to_mailbox: z.string().min(1),
      },
      name: "move_message",
      output: { account: z.string(), id: z.string(), mailbox: z.string() },
      readOnly: false,
      run: async (input, context) => {
        const place = placeOf(input);
        const output = await runScript(
          context,
          MAIL_SCRIPTS.move,
          [...idArgs(input.id), place.account, place.mailbox, input.to_mailbox],
          {
            ...mailPlaceErrors(place),
            9003: messageNotFound(input.id, place),
            9005: `the message's account has no mailbox named "${input.to_mailbox}". list_mailboxes lists each account's.`,
          },
        );
        const [account = "", mailbox = input.to_mailbox] =
          parseRecords(output)[0] ?? [];
        return {
          structured: { account, id: input.id, mailbox },
          text: `Moved message ${input.id} to ${mailbox}${account ? ` in ${account}` : ""}.`,
        };
      },
    }),
    defineTool({
      description:
        "Flag a message, in a color if given, or take its flag off. account and mailbox say where it is, as list_messages printed them.",
      input: {
        account: MailAccount,
        color: z.enum(FLAG_COLORS).optional(),
        flagged: z.boolean(),
        id: MessageId,
        mailbox: Mailbox,
      },
      name: "set_flag",
      output: { message: MessageSchema },
      readOnly: false,
      run: async (input, context) => {
        const place = placeOf(input);
        const output = await runScript(
          context,
          MAIL_SCRIPTS.flag,
          [
            ...idArgs(input.id),
            place.account,
            place.mailbox,
            String(input.flagged),
            String(input.color ? FLAG_COLORS.indexOf(input.color) : -1),
          ],
          { ...mailPlaceErrors(place), 9003: messageNotFound(input.id, place) },
        );
        const message = messageOf(parseRecords(output)[0] ?? []);
        return {
          structured: { message },
          text: `${input.flagged ? `Flagged${input.color ? ` ${input.color}` : ""}` : "Took the flag off"}: "${message.subject}".`,
        };
      },
    }),
    defineTool({
      description:
        "Mark a message read or unread. account and mailbox say where it is, as list_messages printed them.",
      input: {
        account: MailAccount,
        id: MessageId,
        mailbox: Mailbox,
        read: z.boolean(),
      },
      name: "mark_read",
      output: { message: MessageSchema },
      readOnly: false,
      run: async (input, context) => {
        const place = placeOf(input);
        const output = await runScript(
          context,
          MAIL_SCRIPTS.markRead,
          [
            ...idArgs(input.id),
            place.account,
            place.mailbox,
            String(input.read),
          ],
          { ...mailPlaceErrors(place), 9003: messageNotFound(input.id, place) },
        );
        const message = messageOf(parseRecords(output)[0] ?? []);
        return {
          structured: { message },
          text: `Marked "${message.subject}" ${input.read ? "read" : "unread"}.`,
        };
      },
    }),
    defineTool({
      description:
        "Reply to a message in its thread, from the account it came to: opened in Mail for the person to look over and send themselves, or sent now with send. Send only what the person asked you to send, worded as they saw it. account and mailbox say where the message is, as list_messages printed them.",
      input: {
        account: MailAccount,
        all: z.boolean().optional().meta({
          description:
            "Reply to everyone the message went to, not only its sender.",
        }),
        body: z.string(),
        id: MessageId,
        mailbox: Mailbox,
        send: z.boolean().optional(),
      },
      name: "reply_message",
      output: {
        sent: z.boolean(),
        subject: z.string(),
        to: z.array(z.string()),
      },
      readOnly: false,
      run: async (input, context) => {
        const place = placeOf(input);
        const sendNow = input.send === true;
        const text = input.body.replace(/[\r\n]+$/, "");
        if (sendNow && text.trim() === "") {
          throw new ToolRefusal("reply_message needs a body to send.");
        }
        const output = await runScript(
          context,
          MAIL_SCRIPTS.reply,
          [
            ...idArgs(input.id),
            place.account,
            place.mailbox,
            sendNow ? "send" : "draft",
            input.all === true ? "all" : "sender",
            text,
          ],
          { ...mailPlaceErrors(place), 9003: messageNotFound(input.id, place) },
        );
        const [subject = "", recipients = ""] = parseRecords(output)[0] ?? [];
        const to = recipients.split(",").filter(Boolean);
        const toWhom = to.length > 0 ? ` to ${to.join(", ")}` : "";
        return {
          structured: { sent: sendNow, subject, to },
          text: sendNow
            ? `Mail is sending the reply "${subject}"${toWhom}.`
            : `Opened the reply "${subject}"${toWhom} in Mail for the person to look over and send.`,
        };
      },
    }),
  ],
};

// Notes

const NotesAccount = z.string().min(1).optional().meta({
  description:
    "The account to look in, by its name; the one Notes puts new notes in when left out.",
});

const Folder = z.string().min(1).optional().meta({
  description:
    "A folder as a path from its account, as list_folders prints it (Work/Clients).",
});

const NoteSchema = z.object({
  account: z.string(),
  folder: z.string(),
  id: z.string(),
  // Notes opens a note by a link only with an identifier its scripting
  // doesn't give.
  link: z.null(),
  locked: z.boolean(),
  modified: z.string().nullable(),
  name: z.string(),
});

type Note = z.output<typeof NoteSchema>;

/** One note as the scripts' `noteLine` writes it. */
function noteOf(fields: string[]): Note {
  const [id, name, folder, account, modified, locked] = fields;
  return {
    account: account ?? "",
    folder: folder ?? "",
    id: id ?? "",
    link: null,
    locked: locked === "true",
    modified: localIso(modified ?? ""),
    name: name ?? "",
  };
}

/** Notes most recently changed first, at most `limit` of them. */
function notesOf(output: string, limit: number): Note[] {
  return parseRecords(output)
    .map(noteOf)
    .toSorted((a, b) => (b.modified ?? "").localeCompare(a.modified ?? ""))
    .slice(0, limit);
}

function notesPlaceErrors(
  account: string,
  folder: string,
): Record<number, string> {
  return {
    9011: `Notes has no account named "${account}". list_folders names each account's folders.`,
    9012: `${account ? `"${account}"` : "The account Notes puts new notes in"} has no folder "${folder}". list_folders lists them.`,
  };
}

function noteErrors(
  id: string,
  locked = "that note is locked, so only the person can open it, in Notes.",
): Record<number, string> {
  return {
    9013: `no note has the id "${id}". Ids come from list_notes and search_notes.`,
    9014: locked,
    9015: "that note has attachments, which adding to it through Notes' scripting would drop. Make a new note instead, or ask the person to add to it.",
    9019: "that note has a bulleted list or a checklist, which adding to it through Notes' scripting would turn into plain bullets. Make a new note instead, or ask the person to add to it.",
  };
}

export const NOTES_APP: MacAppDefinition = {
  about:
    "Notes on this Mac, with the notes synced to it, iCloud's included. A locked note can be listed but not read, changed, moved or deleted, and a note with attachments, a bulleted list or a checklist can't be added to.",
  bundleId: "com.apple.Notes",
  name: "Notes",
  server: "apple-notes",
  through: "script",
  tools: [
    defineTool({
      description:
        "Every folder, as a path from its account (Work/Clients), with how many notes it has.",
      input: { account: NotesAccount },
      name: "list_folders",
      output: {
        folders: z.array(
          z.object({
            account: z.string(),
            folder: z.string(),
            notes: z.number(),
          }),
        ),
      },
      readOnly: true,
      run: async (input, context) => {
        const account = input.account ?? "";
        const output = await runScript(
          context,
          NOTES_SCRIPTS.folders,
          [account],
          notesPlaceErrors(account, ""),
        );
        return {
          structured: {
            folders: parseRecords(output).map(([name, folder, notes]) => ({
              account: name ?? "",
              folder: folder ?? "",
              notes: Number(notes),
            })),
          },
        };
      },
    }),
    defineTool({
      description:
        "The notes changed most recently, from every folder but Recently Deleted, or from one.",
      input: { account: NotesAccount, folder: Folder, limit: Limit },
      name: "list_notes",
      output: { notes: z.array(NoteSchema) },
      readOnly: true,
      run: async (input, context) => {
        const account = input.account ?? "";
        const folder = input.folder ?? "";
        const output = await runScript(
          context,
          NOTES_SCRIPTS.list,
          [account, folder],
          notesPlaceErrors(account, folder),
        );
        return {
          structured: {
            notes: notesOf(output, input.limit ?? DEFAULT_LIMIT),
          },
        };
      },
    }),
    defineTool({
      description:
        "Notes whose title or text holds the words, as one phrase, outside Recently Deleted unless folder names it.",
      input: {
        account: NotesAccount,
        folder: Folder,
        limit: Limit,
        query: z.string().trim().min(1),
      },
      name: "search_notes",
      output: { notes: z.array(NoteSchema), unsearched: Unsearched },
      readOnly: true,
      run: async (input, context) => {
        const account = input.account ?? "";
        const folder = input.folder ?? "";
        const limit = input.limit ?? DEFAULT_LIMIT;
        const { failed, records } = withFailed(
          await runScript(
            context,
            NOTES_SCRIPTS.search,
            [input.query, account, folder, String(limit)],
            notesPlaceErrors(account, folder),
          ),
        );
        return searchAnswer(
          { notes: notesOf(records, limit) },
          failed,
          "folders",
        );
      },
    }),
    defineTool({
      description:
        "One note's text, by the id list_notes or search_notes printed.",
      input: { id: z.string().min(1) },
      name: "read_note",
      output: { note: NoteSchema.extend({ text: z.string() }) },
      readOnly: true,
      run: async (input, context) => {
        const output = await runScript(
          context,
          NOTES_SCRIPTS.read,
          [input.id],
          noteErrors(input.id),
        );
        const fields = parseRecordWithText(output, 7);
        const note = noteOf(fields);
        const text = fields[6] ?? "";
        return {
          structured: { note: { ...note, text } },
          text: [
            `Title: ${note.name}`,
            `Folder: ${note.account ? `${note.account} › ` : ""}${note.folder}`,
            `Modified: ${note.modified ?? ""}`,
            `Id: ${note.id}`,
            "",
            text,
          ].join("\n"),
        };
      },
    }),
    defineTool({
      description:
        "Make a new note. Without a title, its first line is its title, as in Notes. Without a folder it goes where Notes puts new notes. Each line of body becomes a line of the note.",
      input: {
        account: NotesAccount,
        body: z.string().optional(),
        folder: Folder,
        title: z.string().min(1).optional(),
      },
      name: "create_note",
      output: {
        note: NoteSchema.pick({
          account: true,
          folder: true,
          id: true,
          name: true,
        }),
      },
      readOnly: false,
      run: async (input, context) => {
        const text = (input.body ?? "").replace(/[\r\n]+$/, "");
        if (!input.title && text.trim() === "") {
          throw new ToolRefusal("create_note needs a title, a body, or both.");
        }
        const account = input.account ?? "";
        const folder = input.folder ?? "";
        const output = await runScript(
          context,
          NOTES_SCRIPTS.create,
          [account, folder, noteHtml(text, input.title)],
          notesPlaceErrors(account, folder),
        );
        const [
          id = "",
          name = input.title ?? "",
          path = folder,
          accountName = "",
        ] = parseRecords(output)[0] ?? [];
        return {
          structured: {
            note: { account: accountName, folder: path, id, name },
          },
          text: `Created "${name}" in ${accountName ? `${accountName} › ` : ""}${path}. Its id is ${id}.`,
        };
      },
    }),
    defineTool({
      description:
        "Add lines to the end of a note, each line of text a line of the note. A note with a bulleted list or checklist is refused.",
      input: { id: z.string().min(1), text: z.string().trim().min(1) },
      name: "append_to_note",
      output: { note: z.object({ id: z.string(), name: z.string() }) },
      readOnly: false,
      run: async (input, context) => {
        const output = await runScript(
          context,
          NOTES_SCRIPTS.append,
          [input.id, noteHtml(input.text.replace(/[\r\n]+$/, ""))],
          noteErrors(input.id),
        );
        const [id = input.id, name = input.id] = parseRecords(output)[0] ?? [];
        return {
          structured: { note: { id, name } },
          text: `Added to "${name}".`,
        };
      },
    }),
    defineTool({
      description:
        "Move a note to another folder, by the id list_notes or search_notes printed. Out of Recently Deleted, this puts a deleted note back.",
      input: {
        account: z.string().min(1).optional().meta({
          description:
            "The folder's account, by its name; the note's own when left out.",
        }),
        folder: z.string().min(1).meta({
          description:
            "A folder as a path from its account, as list_folders prints it (Work/Clients).",
        }),
        id: z.string().min(1),
      },
      name: "move_note",
      output: {
        note: NoteSchema.pick({
          account: true,
          folder: true,
          id: true,
          name: true,
        }),
      },
      readOnly: false,
      run: async (input, context) => {
        const account = input.account ?? "";
        const output = await runScript(
          context,
          NOTES_SCRIPTS.move,
          [input.id, account, input.folder],
          {
            ...noteErrors(
              input.id,
              "that note is locked, so only the person can move it, in Notes.",
            ),
            ...notesPlaceErrors(account, input.folder),
            9012: `${account ? `"${account}"` : "The note's account"} has no folder "${input.folder}". list_folders lists them.`,
            9018: "that folder is Recently Deleted; delete_note puts a note there.",
          },
        );
        const [
          id = "",
          name = "",
          folder = input.folder,
          accountName = account,
        ] = parseRecords(output)[0] ?? [];
        return {
          structured: { note: { account: accountName, folder, id, name } },
          text: `Moved "${name}" to ${accountName ? `${accountName} › ` : ""}${folder}.${id ? ` Its id is ${id}.` : ""}`,
        };
      },
    }),
    defineTool({
      description:
        "Delete a note, by the id list_notes or search_notes printed: Notes moves it to Recently Deleted, where the person can still get it back. A note already in Recently Deleted is refused, since deleting it there removes it for good.",
      input: { id: z.string().min(1) },
      name: "delete_note",
      output: {
        note: NoteSchema.pick({ account: true, folder: true, name: true }),
      },
      readOnly: false,
      run: async (input, context) => {
        const output = await runScript(
          context,
          NOTES_SCRIPTS.delete,
          [input.id],
          {
            ...noteErrors(
              input.id,
              "that note is locked, so only the person can delete it, in Notes.",
            ),
            9016: "that note is already in Recently Deleted, where deleting it would remove it for good. Only the person does that, in Notes.",
            9017: "Notes didn't delete that note: it is still in its folder.",
          },
        );
        const [name = "", folder = "", account = "", nowIn = ""] =
          parseRecords(output)[0] ?? [];
        return {
          structured: { note: { account, folder, name } },
          text: `Deleted "${name}" from ${account ? `${account} › ` : ""}${folder}.${nowIn ? ` It is in ${nowIn}.` : ""}`,
        };
      },
    }),
  ],
};

// Messages

/** Who sent a message, or a reaction: a handle, or me, with their name where Contacts has them. */
const SENDER = {
  from: z.string(),
  fromName: z.string().nullable(),
};

const HistoryMessageSchema = z.object({
  attachments: z.array(
    z.object({
      file: z.string().nullable(),
      mime: z.string().nullable(),
      name: z.string().nullable(),
    }),
  ),
  audio: z.boolean(),
  chat: z.number().nullable(),
  date: z.string().nullable(),
  delivered: z.string().nullable(),
  edited: z.boolean(),
  ...SENDER,
  id: z.number(),
  links: z.array(z.string()),
  reactions: z.array(z.object({ ...SENDER, reaction: z.string() })),
  read: z.string().nullable(),
  replyTo: z.number().nullable(),
  text: z.string(),
  unsent: z.boolean(),
});

/** The most messages or conversations one history call returns. */
const HISTORY_MAX = 500;

const HistoryLimit = z
  .int()
  .positive()
  .max(HISTORY_MAX)
  .optional()
  .meta({
    description: `At most this many, ${DEFAULT_LIMIT} by default and ${HISTORY_MAX} at most.`,
  });

/** How many messages on one side, for read_conversation. */
const Side = (description: string) =>
  z
    .int()
    .nonnegative()
    .max(HISTORY_MAX)
    .optional()
    .meta({ description: `${description}; ${HISTORY_MAX} at most.` });

const Chat = z.int().positive().optional().meta({
  description: "One conversation, by the id list_conversations gives.",
});

const HistoryDate = (what: string) =>
  z
    .string()
    .min(1)
    .optional()
    .meta({ description: `${what}, as 2026-10-06 or 2026-10-06T14:30.` });

/**
 * Runs `read` over Messages' history and the person's contacts, and says
 * in the answer when names are missing because Contacts is out of reach.
 */
async function readHistory<T extends Record<string, unknown>>(
  context: ToolContext,
  read: (history: History, reads: MacAppBackend["messagesHistory"]) => T,
): Promise<{ structured: T; text: string }> {
  const { backend } = context;
  const reads = backend.messagesHistory;
  const database = reads.openMessages(
    backend.messagesDatabase,
    backend.macosVersion,
  );
  try {
    const people = await readPeople(context);
    const structured = read({ database, people }, reads);
    const text = JSON.stringify(structured, null, 2);
    return {
      structured,
      text: people.available ? text : `${text}\n\n${people.why}`,
    };
  } finally {
    database.close();
  }
}

/** How long, and how often, Messages' history is looked in for a message just sent. */
const SENT_CHECK_MS = 500;
const SENT_CHECKS = 16;
/** How many more looks, once it is there, for whether it went out or failed. */
const SETTLE_CHECKS = 6;

/**
 * Where a message just sent stands in Messages' history: looked for until
 * it turns up or a few seconds pass (`missing` if it never does), then a few
 * seconds more until it is delivered or failed; null where the history
 * can't be read, so there is nothing to tell.
 */
async function sentInHistory(
  context: ToolContext,
  sent: { since: Date; text: string; to: string },
): Promise<"missing" | null | SentStatus> {
  const { backend, signal } = context;
  const reads = backend.messagesHistory;
  let database;
  try {
    database = reads.openMessages(
      backend.messagesDatabase,
      backend.macosVersion,
    );
  } catch {
    return null;
  }
  const wait = () =>
    new Promise((resolve) => setTimeout(resolve, SENT_CHECK_MS));
  try {
    let status: null | SentStatus = null;
    for (let check = 0; check < SENT_CHECKS; check++) {
      status = reads.sentMessageStatus(database, sent);
      if (status !== null) {
        break;
      }
      if (signal?.aborted) {
        return null;
      }
      await wait();
    }
    if (status === null) {
      return "missing";
    }
    for (
      let check = 0;
      check < SETTLE_CHECKS &&
      status.error === 0 &&
      !status.delivered &&
      !signal?.aborted;
      check++
    ) {
      await wait();
      status = reads.sentMessageStatus(database, sent) ?? status;
    }
    return status;
  } finally {
    database.close();
  }
}

/**
 * What send_message says of where the message stands, and its one word for
 * it; a send Messages marked failed is a refusal, so it never reads as sent.
 */
function sendOutcome(
  status: "missing" | null | SentStatus,
  to: string,
  sms: boolean,
): {
  said: string;
  status: "delivered" | "missing" | "sending" | "sent" | null;
} {
  const how = sms ? "as a text" : "by iMessage";
  if (status === null) {
    return { said: `Messages is sending it to ${to} ${how}.`, status: null };
  }
  if (status === "missing") {
    return {
      said: `Messages said it sent it, but it isn't in the conversation with ${to} in Messages' history, so it may not have gone. Tell the person, and have them look in Messages before sending it again.`,
      status: "missing",
    };
  }
  if (status.error !== 0) {
    throw new ToolRefusal(
      `Messages couldn't send it to ${to} (error ${status.error}); it shows as Not Delivered in the conversation. Tell the person; they can retry it from Messages.`,
    );
  }
  if (status.delivered) {
    return { said: `Delivered to ${to} ${how}.`, status: "delivered" };
  }
  return status.sent
    ? { said: `Sent to ${to} ${how}, not yet delivered.`, status: "sent" }
    : {
        said: `Messages is still sending it to ${to} ${how}; it isn't sent yet.`,
        status: "sending",
      };
}

/**
 * The handle a message goes to: what the agent wrote, spelled as Messages'
 * history spells that person's handle where it has one, so a number written
 * without its country code reaches the conversation already there. A name
 * is refused, since Messages would start a conversation with no one, and so
 * is a number that ends several in the history.
 */
function sendHandle(context: ToolContext, to: string): string {
  const written = to.trim();
  if (!isHandleSpelling(written)) {
    throw new ToolRefusal(
      `to is a phone number or an email, and "${to}" is neither. list_conversations with \`with\` finds a person's.`,
    );
  }
  const { backend } = context;
  let database;
  try {
    database = backend.messagesHistory.openMessages(
      backend.messagesDatabase,
      backend.macosVersion,
    );
  } catch {
    return written;
  }
  try {
    const spellings = backend.messagesHistory.historySpellings(
      database,
      written,
    );
    if (spellings.length > 1) {
      throw new ToolRefusal(
        `"${to}" could be any of ${spellings.join(", ")}. Pass the whole number, with its country code.`,
      );
    }
    return spellings[0] ?? written;
  } finally {
    database.close();
  }
}

export const MESSAGES_APP: MacAppDefinition = {
  about:
    "Messages on this Mac: sends iMessages, and texts through the person's iPhone, and reads past conversations from Messages' own history. macOS protects that history, so reading it needs the person to let Instrument in once; a refused read says how for this Mac's macOS. When the work needs past messages and a read is refused, tell the person that first, in a sentence, before any screenshot, export or file-picker fallback, and let them choose. People are named from Contacts where Instrument is allowed into it; `with` takes a name then, and a phone number or email always. Attachments are files on this Mac, by their full paths.",
  bundleId: "com.apple.MobileSMS",
  name: "Messages",
  server: "apple-messages",
  through: "script",
  tools: [
    defineTool({
      description:
        "Conversations, most recently active first: each its id, the people in it, the group's name if it has one, its last message, how many messages it has and how many the person hasn't read, and whether it awaits a reply from them.",
      input: {
        awaiting_reply: z.boolean().optional().meta({
          description:
            "Only conversations whose last message is someone else's.",
        }),
        limit: HistoryLimit,
        name: z.string().min(1).optional().meta({
          description: "Only groups whose name has these words.",
        }),
        since: HistoryDate("Only conversations active since this date"),
        with: z.string().min(1).optional().meta({
          description:
            "Only conversations with this person, by name as Contacts has it or a phone number or email.",
        }),
      },
      name: "list_conversations",
      output: {
        conversations: z.array(
          z.object({
            awaitingReply: z.boolean(),
            id: z.number(),
            link: z.string().nullable(),
            lastMessage: z
              .object({
                ...SENDER,
                date: z.string().nullable(),
                text: z.string(),
              })
              .nullable(),
            messages: z.number(),
            name: z.string().nullable(),
            participants: z.array(
              z.object({ handle: z.string(), name: z.string().nullable() }),
            ),
            service: z.string().nullable(),
            unread: z.number(),
          }),
        ),
      },
      reachesApp: false,
      readOnly: true,
      run: (input, context) =>
        readHistory(context, (history, reads) => ({
          conversations: reads.listConversations(history, {
            ...(input.awaiting_reply !== undefined && {
              awaitingReply: input.awaiting_reply,
            }),
            limit: input.limit ?? DEFAULT_LIMIT,
            ...(input.name !== undefined && { name: input.name }),
            ...(input.since !== undefined && { since: input.since }),
            ...(input.with !== undefined && { with: input.with }),
          }),
        })),
    }),
    defineTool({
      description:
        "Past messages, newest first, across conversations or in one: each its id, date, sender, text, links, attachments, reactions, the message it replies to inline, whether it was edited or unsent, and when it was delivered and read.",
      input: {
        chat: Chat,
        from_me: z.boolean().optional().meta({
          description:
            "true for only the person's own messages, false for only others'.",
        }),
        has: z.enum(["attachment", "link"]).optional().meta({
          description: "Only messages with an attachment, or with a link.",
        }),
        limit: HistoryLimit,
        since: HistoryDate("From this date"),
        text: z.string().min(1).optional().meta({
          description: "Only messages whose text has this, in any case.",
        }),
        until: HistoryDate("Before this date"),
        with: z.string().min(1).optional().meta({
          description:
            "A person, by name as Contacts has it or a phone number or email: their messages anywhere, and the person's replies in their one-to-one conversation.",
        }),
      },
      name: "search_messages",
      output: { messages: z.array(HistoryMessageSchema) },
      reachesApp: false,
      readOnly: true,
      run: (input, context) =>
        readHistory(context, (history, reads) => ({
          messages: reads.searchMessages(history, {
            ...(input.chat !== undefined && { chat: input.chat }),
            ...(input.from_me !== undefined && { fromMe: input.from_me }),
            ...(input.has !== undefined && { has: input.has }),
            limit: input.limit ?? DEFAULT_LIMIT,
            ...(input.since !== undefined && { since: input.since }),
            ...(input.text !== undefined && { text: input.text }),
            ...(input.until !== undefined && { until: input.until }),
            ...(input.with !== undefined && { with: input.with }),
          }),
        })),
    }),
    defineTool({
      description:
        "One conversation in order, oldest first, for the context around a message: around a message by its id, around a date, or its latest messages. Each message as search_messages gives it.",
      input: {
        after: Side(
          `How many messages after the message or date, ${DEFAULT_LIMIT / 2} by default`,
        ),
        around: z.int().positive().optional().meta({
          description:
            "A message's id, from search_messages; its conversation is read unless chat or with names one.",
        }),
        at: HistoryDate("Around this date"),
        before: Side(
          `How many messages before it, or the latest this many where neither around nor at is given; ${DEFAULT_LIMIT / 2} by default`,
        ),
        chat: Chat,
        with: z.string().min(1).optional().meta({
          description:
            "A person, by name as Contacts has it or a phone number or email: their one-to-one conversation.",
        }),
      },
      name: "read_conversation",
      output: { messages: z.array(HistoryMessageSchema) },
      reachesApp: false,
      readOnly: true,
      run: (input, context) =>
        readHistory(context, (history, reads) => ({
          messages: reads.readConversation(history, {
            after: input.after ?? DEFAULT_LIMIT / 2,
            ...(input.around !== undefined && { around: input.around }),
            ...(input.at !== undefined && { at: input.at }),
            before: input.before ?? DEFAULT_LIMIT / 2,
            ...(input.chat !== undefined && { chat: input.chat }),
            ...(input.with !== undefined && { with: input.with }),
          }),
        })),
    }),
    defineTool({
      description:
        "Send a message to one person, as an iMessage, or as a text with sms, which needs their iPhone to forward texts to this Mac. Send only what the person asked you to send, worded as they saw it.",
      input: {
        sms: z.boolean().optional(),
        text: z.string().trim().min(1),
        to: z
          .string()
          .min(1)
          .meta({ description: "A phone number or an email." }),
      },
      name: "send_message",
      output: {
        inHistory: z.boolean().nullable(),
        sms: z.boolean(),
        status: z.enum(["delivered", "missing", "sending", "sent"]).nullable(),
        to: z.string(),
      },
      readOnly: false,
      run: async (input, context) => {
        const sms = input.sms === true;
        const to = sendHandle(context, input.to);
        // A second back, since Messages' dates and this clock round apart.
        const since = new Date(Date.now() - 1000);
        await runScript(
          context,
          MESSAGES_SCRIPTS.send,
          [to, sms ? "sms" : "imessage", input.text],
          {
            9021: sms
              ? "Messages can't send texts from this Mac: the person's iPhone has to forward them to it, under Settings › Messages › Text Message Forwarding."
              : "Messages has no iMessage account on this Mac. The person signs in to iMessage in Messages' settings.",
          },
        );
        const found = await sentInHistory(context, {
          since,
          text: input.text,
          to,
        });
        const outcome = sendOutcome(found, to, sms);
        return {
          structured: {
            inHistory: found === null ? null : found !== "missing",
            sms,
            status: outcome.status,
            to,
          },
          text: outcome.said,
        };
      },
    }),
  ],
};
