import { chatDir, loadChatIndex } from "../../src/lib/record-folders";
import {
  ChatRecords,
  installChatRecords,
} from "../../src/lib/records/chat-records";
import {
  installPlaces,
  type WorkspacePlaces,
  workspacePlaces,
} from "../../src/lib/workspace-places";
import { installProcessWide } from "../../src/lib/process-wide";
import { installReporter } from "../../src/lib/reporter";
import { PERSON_ALLOWS } from "../../src/test/helpers/person-allows";

/**
 * Installs what a start of the workspace would (`startWorkspace`), for a
 * script that reads or writes a workspace's files and starts none: its
 * places, and what the whole process does alike. An error it reports goes
 * nowhere.
 */
export function installForScript(places: WorkspacePlaces): void {
  installPlaces(places);
  installReporter(() => undefined);
  installProcessWide({ files: {}, preferences: PERSON_ALLOWS });
}

/**
 * Reads the index of the chats in the places a script installed, and puts in
 * place the records every read of a chat goes through (`ChatReads`), as a
 * workspace does as it opens.
 */
export async function loadChatsForScript(
  options: { namesSkipped?: boolean } = {},
): Promise<void> {
  await loadChatIndex(undefined, options);
  const { appVersion, deviceId } = workspacePlaces();
  installChatRecords(
    new ChatRecords({ app: appVersion, device: deviceId, dirOf: chatDir }),
  );
}
