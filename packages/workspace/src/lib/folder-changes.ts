import { type SessionHistory } from "./records/fold";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { type ToldFolders } from "../schemas/told";
import { chatGrants } from "./chat/grants";
import { folderReach } from "./chat/folder-reach";
import { baselineRecorded, partsAfter } from "./last-told";
import { shellPath } from "./shell-path";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * The granted folders the session's model was last told it reaches: what its
 * baseline listed, with each folder note since laid over it, a permission
 * answer's folders among them. Undefined where the session has no baseline
 * that recorded them.
 */
function lastToldFolders(history: SessionHistory): ToldFolders | undefined {
  const recorded = baselineRecorded(history, "folders");
  if (recorded === undefined) {
    return undefined;
  }
  return partsAfter(
    history.messages,
    ["data-folderChanges", "data-permissionAnswer"],
    recorded.writtenAt,
  ).reduce<ToldFolders>((told, note) => {
    const { added, removed } =
      note.type === "data-folderChanges"
        ? note.data
        : { added: note.data.folders ?? [], removed: [] };
    const gone = new Set(removed.map(({ path }) => path));
    const kept = told.filter(({ path }) => !gone.has(path));
    const known = new Set(kept.map(({ path }) => path));
    return [
      ...kept,
      ...added
        .filter(({ path }) => !known.has(path))
        .map(({ device, path }) => ({ ...(device && { device }), path })),
    ];
  }, recorded.value);
}

/**
 * The folders granted in the chat on this computer, as its agent reaches
 * them, each marked as this computer's: what a baseline records it told, and
 * what a later message is measured by.
 */
export async function grantedFolders(chatId: ChatId): Promise<ToldFolders> {
  const { deviceId } = getWorkspaceConfig();
  const grants = await chatGrants(chatId);
  const granted = new Set<string>(grants.map((grant) => grant.path));
  return Object.values(await folderReach(chatId, grants))
    .filter((folder) => granted.has(folder.path))
    .map((folder) => ({ device: deviceId, path: folder.path }));
}

/**
 * Diffs the folders granted in the chat on this computer, as the agent
 * reaches them, against what the session was last told (`lastToldFolders`)
 * to find folders granted or taken back since. The standing folder list lives in the session
 * context, which is written once, so this is what tells the session the same
 * turn. Returns a `data-folderChanges` part to attach to the user message,
 * which is itself the record of the telling, or undefined when there is no
 * baseline yet or nothing changed. An idle session only learns about changes
 * once it next gets a message.
 *
 * Must run after any grant for this message, so a folder sent with it is told
 * here the same turn instead of lagging behind.
 */
export async function detectFolderChanges({
  chatId,
  history,
  messageId,
  sessionId,
}: {
  /** The session's history the note is worked out from; see `newMessage`. */
  history: SessionHistory;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<SessionMessagePart.Type | undefined> {
  const told = lastToldFolders(history);
  if (!told) {
    return undefined;
  }
  const { deviceId } = getWorkspaceConfig();
  const current = await grantedFolders(chatId);

  const currentPaths = new Set(current.map((folder) => folder.path));
  const toldPaths = new Set(told.map((folder) => folder.path));
  // A folder granted since: attached to a message or allowed from a
  // card. The mount is already live -- the sandbox is built from the
  // chat's grants every turn -- so what this
  // carries is the telling, without which the model has a folder it was
  // never told it had and a standing list that contradicts it.
  const added = current.filter((folder) => !toldPaths.has(folder.path));
  // Taken back only where this computer granted it: a grant is one
  // computer's, so a folder told on another one is simply not granted
  // here, and reaching for it raises a card like any other.
  const removed = told.filter(
    (folder) => folder.device === deviceId && !currentPaths.has(folder.path),
  );
  if (added.length === 0 && removed.length === 0) {
    return undefined;
  }

  // Spelled now, as the shell spells them on this computer, so the note
  // reads the same wherever the chat is read later.
  const spelled = (folders: ToldFolders) =>
    folders.map(({ device, path }) => ({
      agentPath: shellPath(path),
      ...(device && { device }),
      path,
    }));
  return {
    data: { added: spelled(added), removed: spelled(removed) },
    metadata: {
      createdAt: new Date(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-folderChanges",
  };
}
