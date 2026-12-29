import {
  type ChatGrant,
  readablePermissionSettings,
  updateChatPermissions,
} from "../permissions/rules";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { getCurrentDate } from "../get-current-date";
import { composedPath } from "../host-path";

/**
 * The folders granted in a chat, oldest first.
 *
 * Kept on this computer rather than in the chat, since every one of them
 * names a folder here; see `chats` in the permission settings. None while
 * those can't be read, when they open nothing.
 */
export async function chatGrants(chatId: ChatId): Promise<ChatGrant[]> {
  const settings = await readablePermissionSettings();
  return settings?.chats[chatId]?.grants ?? [];
}

/**
 * Grants a chat a folder, read and write. A folder already granted keeps the
 * grant it has. A grant of a file at the same path opens nothing in the
 * folder, so the folder's takes its place.
 */
export async function grantFolder({
  chatId,
  path,
  source,
}: {
  chatId: ChatId;
  path: string;
  source: ChatGrant["source"];
}): Promise<ChatGrant> {
  return addGrant(chatId, { path, source });
}

/**
 * Grants a chat a file, read and write, where it is on disk: one the user
 * sent, or one a card asked for. The rules open that file alone, whatever
 * its folder's place says.
 */
export async function grantFile({
  chatId,
  path,
  source = "attached",
}: {
  chatId: ChatId;
  path: string;
  source?: ChatGrant["source"];
}): Promise<ChatGrant> {
  return addGrant(chatId, { kind: "file", path, source });
}

/** Where a shell on another thread sends the grant of a folder it made, to be written on the host. */
let forwardMadeFolder: ((made: MadeFolder) => Promise<void>) | undefined;

export type MadeFolder = { chatId: ChatId; path: string };

export function setMadeFolderForwarder(
  next: (made: MadeFolder) => Promise<void>,
): void {
  forwardMadeFolder = next;
}

/**
 * Grants a chat the new folder its own command made directly in the home
 * folder (`newHomeFolder`), as a card's yes would.
 */
export async function grantMadeFolder(made: MadeFolder): Promise<void> {
  if (forwardMadeFolder) {
    await forwardMadeFolder(made);
    return;
  }
  await addGrant(made.chatId, { path: made.path, source: "made" });
}

async function addGrant(
  chatId: ChatId,
  {
    kind,
    path,
    source,
  }: { kind?: ChatGrant["kind"]; path: string; source: ChatGrant["source"] },
): Promise<ChatGrant> {
  const wanted = AbsolutePathSchema.parse(path);
  let granted: ChatGrant | undefined;
  await updateChatPermissions(chatId, (held) => {
    const there = held.grants.find((grant) => isGrantOf(grant, wanted));
    if (there && (there.kind === undefined || kind === "file")) {
      granted = there;
      return held;
    }
    granted = {
      grantedAt: getCurrentDate(),
      ...(kind && { kind }),
      path: wanted,
      source,
    };
    return {
      ...held,
      grants: [...held.grants.filter((grant) => grant !== there), granted],
    };
  });
  if (!granted) {
    throw new Error(`${path} was not granted`);
  }
  return { ...granted, path: wanted };
}

/** Whether a stored grant is of a folder, by the path it has. */
function isGrantOf(grant: ChatGrant, folder: string): boolean {
  return composedPath(grant.path) === composedPath(folder);
}
