import { type ChatId } from "../schemas/chat-id";
import { ChatReads } from "./chat-reads";
import { listComputers } from "./computers";
import { chatRecords } from "./records/chat-records";
import { type SessionHistory } from "./records/fold";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { jobHandedTo, listBackgroundProcesses } from "./background-processes";
import { getCurrentDate } from "./get-current-date";
import { partsAfter } from "./last-told";
import { getWorkspaceConfig } from "./workspace-config";
import { awakeMs } from "./awake-clock";

type ProcessNote = Extract<
  SessionMessagePart.DataPart,
  { type: "data-backgroundProcesses" }
>;

/**
 * The processes a computer's notes last told the session are there: each
 * takes away what it says ended and adds what it says is running.
 */
function lastToldProcesses(
  notes: readonly ProcessNote[],
): { command: string; id: string }[] {
  return notes.reduce<{ command: string; id: string }[]>((told, note) => {
    const gone = new Set([
      ...note.data.ended.map(({ id }) => id),
      ...note.data.running.map(({ id }) => id),
    ]);
    return [
      ...told.filter(({ id }) => !gone.has(id)),
      ...note.data.running.map(({ command, id }) => ({ command, id })),
    ];
  }, []);
}

/**
 * What the session was told is running, on this computer and on the
 * person's others: a process is its computer's, and so is its id. One of a
 * computer that quit, or is no longer among theirs, ended with it. Only the
 * session's own notes, since a process belongs to the session that started
 * it, and a task's inherited history tells of its chat's.
 */
async function toldProcesses(
  chatId: ChatId,
  history: SessionHistory,
): Promise<{
  elsewhere: SessionMessageDataPart.BackgroundProcessesDataPart["elsewhere"] &
    object;
  here: { command: string; id: string }[];
}> {
  const notes = partsAfter(history.own, ["data-backgroundProcesses"]);
  const writers = notes.length > 0 && (await ChatReads.writers({ chatId }));
  const here = chatRecords().device;
  const writerOf = (note: ProcessNote) =>
    (writers && writers.isOk()
      ? writers.value.get(note.metadata.messageId)
      : undefined) ?? here;
  if (notes.every((note) => writerOf(note) === here)) {
    return { elsewhere: [], here: lastToldProcesses(notes) };
  }
  const others = (await listComputers()).filter(
    (computer) => !computer.here && computer.state.kind !== "closed",
  );
  const own = notes.filter((note) =>
    others.every(({ device }) => device !== writerOf(note)),
  );
  const told = own.flatMap((note) => note.data.elsewhere ?? []);
  return {
    elsewhere: others.flatMap(({ device, name }) =>
      lastToldProcesses(notes.filter((note) => writerOf(note) === device))
        .filter(
          ({ command, id }) =>
            !told.some(
              (each) =>
                each.device === device &&
                each.id === id &&
                each.command === command,
            ),
        )
        .map((process) => ({ ...process, computer: name, device })),
    ),
    here: lastToldProcesses(own),
  };
}

/**
 * What this session still has running, for the turn about to start.
 *
 * The problem it solves is that the registry lives in memory and the transcript
 * does not. A tool result from an earlier turn says `bg_1` was running *then*;
 * nothing says whether it is running now. So an agent picking a conversation
 * back up either starts a second copy of a server that is already listening, or
 * tells the user to open a URL for a process that has since been killed.
 *
 * Attached only when the answer changed, the way the browser status part
 * is: restating an unchanged list every turn spends context saying
 * something the agent was already told and has no reason to doubt.
 *
 * `ended` is the half that a restart needs. Nothing in the registry survives a
 * quit, so after one there is no process to describe -- and silence would leave
 * the agent believing the last thing it was told, which was that a server was
 * up. Naming what went away is the only way to correct that.
 */
export async function createBackgroundProcessesPart({
  chatId,
  createdAt,
  history,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  /** The session's history the note is worked out from; see `newMessage`. */
  history: SessionHistory;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    const { elsewhere, here: previous } = await toldProcesses(chatId, history);

    const now = getCurrentDate().getTime();
    const processes = listBackgroundProcesses(sessionId);
    const running = processes
      .filter((process) => process.status === "running")
      .map((process) => ({
        command: process.command,
        id: process.id,
        runningForMs: awakeMs(process.startedAt.getTime(), now),
      }));

    // A stop that timed out leaves a process that may or may not still be there,
    // which is what `termination-uncertain` means and what `fg` says about one in
    // words. It is therefore in neither list: calling it running would claim a
    // server is up, and calling it ended would tell the agent to start a second
    // copy of something still holding the port. It stays in what this session has
    // been told (no note names it ended), so it is reported as ended once it
    // settles or the app restarts.
    const stillThere = processes
      .filter(
        (process) =>
          process.status === "running" ||
          process.status === "termination-uncertain",
      )
      .map(({ command, id }) => ({ command, id }));
    const stillThereIds = new Set(stillThere.map((process) => process.id));
    // One handed to a task went on running there, which `task new` said.
    const ended = previous.filter(
      (process) =>
        !stillThereIds.has(process.id) &&
        jobHandedTo(sessionId, process.id) === undefined,
    );

    // Nothing running and nothing to correct is the common case.
    if (running.length === 0 && ended.length === 0 && elsewhere.length === 0) {
      return undefined;
    }
    // Nothing has gone away and nothing is running that the session was not
    // told of. Durations move on their own and are not news; what is running
    // is.
    if (
      ended.length === 0 &&
      elsewhere.length === 0 &&
      running.every((process) =>
        previous.some((earlier) => earlier.id === process.id),
      )
    ) {
      return undefined;
    }

    return {
      data: {
        ...(elsewhere.length > 0 ? { elsewhere } : {}),
        ended,
        running,
      },
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-backgroundProcesses",
    };
  } catch (error) {
    getWorkspaceConfig().captureException(error);
    return undefined;
  }
}
