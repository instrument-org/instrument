import { type SessionMessage } from "../../schemas/session/message";
import { BLOBS_FOLDER_NAME } from "./blobs";
import { type LogRecord, type SettingField } from "./record";

/**
 * What the chat-history skill tells the agent of a chat's records, so it can
 * search and read them itself. Keyed by the record format's own types: a record, a message role
 * or a setting the format adds or drops fails the type check here until this
 * says what it is, so the agent is never told of a record that is not there.
 * The file names are checked against the parser in the test beside this.
 */

/** Every record a session's log holds, by its `t`. */
const LOG_RECORDS = {
  message:
    "a message, with its `role` and `id`; its words are in the `part` records that name it",
  part: "a piece of a message, which `part.metadata.messageId` names: `text` and `reasoning` hold words, `tool-<name>` a call with its `input` and `output`, `file` a file. The newest record of a part's id is the one that stands. A path the app wrote that starts `workspace:/` is from the workspace's top level",
  retract:
    "the `messages` it names are no longer in the session; with `edited`, the user edited that message, and these are it and what followed it, kept as an earlier version of the conversation",
  rollover:
    "the context window was reset after message `after`; `windows` says, by model, whether that still holds (`lifted` when the model has room for everything). The newest record stands",
  session:
    "the log's first line: `parent` and `forkedAt` on a task, a session the chat started, whose history is its parent's up to `forkedAt` (with the parent's baseline as the task began, wherever its id sorts), then its own, and `startedAs`, the title it was started with",
  sites:
    "the hosts the session's browser has been on, oldest first, in `visited`; the newest record stands",
  stop: "the turn was stopped, `by` saying who: `person`, `agent` (the chat's agent stopping its task) or `app` (it quit), and `turn`, when present, the message that began the turn it ended: a stop from one device says nothing of a turn another device began after that message",
  turnBegan:
    "a turn of the session began on the log's device, for the message in `turn`, before its first request to the model; `ask`, when present, is the `turn` ask of a `deviceAsk` it runs for. Trying again is another turn of the same message",
  turnEnded:
    "that device's newest turn of the message in `turn` ended, `how` saying how: `finished`, `stopped` (by a stop, the app quitting or a newer message), `failed` (an error or a timeout), `limit` (its reply ran out of room to write), `card` (it put up a card, and the answer begins the next) or `cutOff` (the app went without quitting, written the next time it opened the chat). A begin with no end is a turn still under way, or cut off with the chat not opened there since; logs from before these records have neither",
  ask: "something the chat waits on the person for, whole in `ask`: a `permission` for a folder, app or tab (`on`, `target`), a `question` (a `choose` call), a `sign-in` (a `connect_app` call), or a `pick` (a `pick_files` call: files or photos for the person to choose on its computer, moved past by the message carrying them), written by the computer it belongs to (`ask.device`) and only there; the newest record of an ask's `id` stands, and its `stage` says where it is: `open`, `taken` (the answer it took), `waiting` on the system with the yes given, or `closed` with its `outcome` and whether its askers were `woken`",
  answer:
    "a device's answer to the ask `ask` names, the device being the log's, in `given`: a permission's `allowed`, `always` or `declined`, a question's replies, a sign-in's Not now, the first fresh one in the logs winning, or `stopped`, a Stop that took the `askers` entries it names (each a `sessionId` and the `at` the ask gave it) off it",
  delete:
    "the user deleted the chat, in the log of its own session: the chat is deleted when its `delete` records had read every message of the user's and every `putBack` in that session, each what is before it in its own log and, of every other log, up to the `seq` that `read` gives for it, by the `dev_` part of its name; `archived` names the `archived` setting it stands on",
  putBack: "the user put the deleted chat back, in the log of its own session",
  tick: "the user ticked (`checked`) or unticked an item of a task list in a reply: the reply's text part in `part`, the item's words in `item`, and `written`, how the reply wrote it; the newest record of a `part` and `item` stands",
  cardEdit:
    "the user edited a message card in a reply before sending it: the card in `card` (the reply's text part in `partId`, its place among that part's message fences in `fence`), and its words and recipients as edited in `words`, or no `words` when they put it back as written; the newest record of a card stands",
  deviceAsk:
    "something one of the user's devices asked another to do in the chat, whole in `ask`: its `id`, its `kind` (`task`: start the task in `task`, its session, `handle`, `title`, `brief` and the chat's message it carries on from in `forkedAt`; `stop`: stop the turn of the session in `stop`, started by the ask it names in `ask`, or the one answering the message it names in `message`; `turn`: run the chat's turn for the message in `turn`, once the computer the stop `after` names is asked of has stopped, when it moved from there), the device it names in `device`, the one that asked in `from`, and `withdrawn` when taken back before an answer; the newest record of an ask's `id` stands",
  deviceAnswer:
    "the answer of the device a `deviceAsk` names, the device being the log's: `ask` is the ask's id, `result` `taken` or `refused`, with the refusal's `reason` (`expired`, `future`, `unknown-kind`, `ended`, `missing-file`, `no-model`, `finished`), or on a stop taken `unstarted` when the task it stops never started there; written once before acting, the first from that device standing, and one from any other device counting for nothing",
  deviceDone:
    "that the device a `turn` `deviceAsk` names, the device being the log's, is done with it: `ask` is the ask's id, `how` how it came out, as `turnEnded` says it for the turn that ran for the message, read it partway or was stopped with it waiting, or `stopped` (before it began), `moved` (the message went to another computer first) or `dropped` (nothing says how); its newest for an ask stands, and logs from before these records have none",
} satisfies Record<LogRecord["t"], string>;

/** Every role a message record has. */
const MESSAGE_ROLES = {
  assistant: "you",
  "session-context":
    "what the app told you at the start, the same in every chat and no part of the conversation",
  system: "a note the app added for you",
  user: "the user",
} satisfies Record<SessionMessage.Type["role"], string>;

/** Every field a setting sets. */
const SETTING_FIELDS = {
  archived: "whether it is archived",
  choice:
    "how hard that model thinks and whether it runs fast, when the user chose; `null` is the model's defaults",
  computer:
    "the computer, by device id, the user picked to run the messages they send from the device that wrote the line, set on the chat's own session; `null` is that device itself",
  model:
    "the model the chat runs on, as a model URI, set on the chat's own session",
  starred: "whether it is starred",
  title:
    "its title, in `value.text`; `value.auto` is true while the app may still rename it",
  project: "its project id, a key of the `projects` store, or `null` for none",
  schedule:
    "when it runs by itself: `name`, `rule` (a JSCalendar recurrence), `paused` and `runsOn` (the device that runs it), or `null` for none",
  unread:
    "`new` or `marked` (the user marked it) while unread, `null` once read",
} satisfies Record<SettingField, string>;

/** The names the guide gives a chat's record files, checked by its test. */
export const RECORD_FILE_EXAMPLES = {
  log: "<session>.<device>.jsonl",
  settings: "settings.<device>.jsonl",
} as const;

/** Each entry as a bullet of its own, `depth` levels in. */
function listed(entries: Record<string, string>, depth: number): string[] {
  const indent = "  ".repeat(depth);
  return Object.entries(entries).map(
    ([name, meaning]) => `${indent}- \`${name}\`: ${meaning}`,
  );
}

/**
 * The chat-history skill's `records.md`: the files in a chat's records and
 * every record in them, held equal to this by its test.
 */
export function chatRecordsReference(): string {
  return [
    "# Chat records",
    "",
    "A chat's folder holds JSON Lines files, one record per line, with `t` naming the record.",
    "",
    `- \`${RECORD_FILE_EXAMPLES.log}\`: one session's log as one device wrote it (\`.2\` and on once it grew long). Its records, by \`t\`:`,
    ...listed(LOG_RECORDS, 1),
    "  - A message's `role`, at `.message.role` on its `message` record, so `jq 'select(.role==\"user\")'` finds nothing:",
    ...listed(MESSAGE_ROLES, 2),
    `- \`${RECORD_FILE_EXAMPLES.settings}\`: \`set\` records, one per change a device made to a session, the newest of each \`session\` and \`field\` standing:`,
    ...listed(SETTING_FIELDS, 1),
    `- \`${BLOBS_FOLDER_NAME}/\`: bytes a tool returned, which its part names in a \`blob\` field (\`sha256-<hex>.<ext>\`).`,
    `  - \`derived-sha256-<hex>-<how>\`: an image as a request sends it, made once from the bytes \`<hex>\` names, so every later request sends the same bytes.`,
    "",
  ].join("\n");
}
