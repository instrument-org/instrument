import { type SessionMessage } from "../../schemas/session/message";
import { cacheByChatGeneration } from "../chat-generation";
import { ChatReads } from "../chat-reads";
import {
  type PersonFiles,
  PersonFilesReader,
} from "../transcript/person-files";
import { type Derived, kept, unkept } from "../workspace-index";
import { type SessionRef } from "./activity";
import { type TaskSlice, taskSlices } from "./task-slices";

/**
 * Which files are the person's, by a task's records and those it carries on
 * from its chat, as its own transcript reads them.
 */
const personFiles = cacheByChatGeneration<PersonFiles | undefined>(
  (read) => read !== undefined,
);

/**
 * The stretches of a task with no agent at work, which hold until something
 * writes in it: the list reads every task of a chat again at each change to
 * any of them.
 */
const settledSlices = cacheByChatGeneration<Derived<TaskSlice[]>>(
  ({ keep }) => keep,
);

/** A task's stretches (`taskSlices`), from its own messages, already read. */
export async function readTaskSlices(
  ref: SessionRef,
  {
    messages,
    working,
  }: { messages: SessionMessage.WithParts[]; working: boolean },
): Promise<TaskSlice[]> {
  const { chatId, sessionId } = ref;
  const read = async () => {
    const theirs = await personFiles(chatId, sessionId, () =>
      readPersonFiles(ref),
    );
    const slices = taskSlices(messages, theirs);
    // Messages that could not be read come as none.
    return theirs && messages.length > 0 ? kept(slices) : unkept(slices);
  };
  const { value } = working
    ? await read()
    : await settledSlices(chatId, sessionId, read);
  return value;
}

async function readPersonFiles({
  chatId,
  sessionId,
}: SessionRef): Promise<PersonFiles | undefined> {
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    return undefined;
  }
  const reader = new PersonFilesReader(chatId);
  reader.read(history.value.messages);
  return reader.current;
}
