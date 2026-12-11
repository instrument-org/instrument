import { type ChatId } from "../../schemas/chat-id";
import { type LayoutTab } from "../../schemas/group-layout";
import { writingChatRecords } from "../records/chat-records";
import { resolveWorkspaceFilePaths } from "../resolve-workspace-file-path";
import { resolveChat, sessionOfChat } from "../record-folders";

/**
 * A tab the chat's group had open beside the chat, as the chat's records
 * last saw it. `ids` are the tabs that showed its address, which stay with
 * a tab as it navigates. `wasUp` when it was the tab up on its side in this
 * layout or any one before it, which is when the person had it in front.
 */
type LeftOpenTab = Pick<LayoutTab, "address" | "byAgent" | "kind" | "title"> & {
  ids: string[];
  wasUp?: boolean;
};

/**
 * What a chat had open beside it, and when its records last saw the group.
 * `chatTab` is the id of the chat's own tab in that layout.
 */
export interface LeftOpen {
  at: Date;
  chatTab?: string;
  tabs: LeftOpenTab[];
}

/** The kinds of tab a chat can open again beside itself: a page, a file or a folder. */
const REOPENABLE = new Set<LayoutTab["kind"]>(["file", "folder", "website"]);

/**
 * The pages, files and folders open in a chat's tab group beside it, from
 * the last group layout its own session recorded: with a send
 * (`data-groupLayout`) or as a turn ended (`data-turnEndLayout`), each
 * written when the group changed since the one before. Undefined for a chat
 * with no layout or nothing reopenable in it.
 *
 * A file or folder is answered where it is on this computer, so a layout
 * another computer recorded names the tab open here by the same address.
 */
export async function leftOpenOf(
  chatId: ChatId,
): Promise<LeftOpen | undefined> {
  const records = writingChatRecords();
  const sessionId = sessionOfChat(chatId);
  if (
    !records ||
    sessionId === undefined ||
    resolveChat(chatId) === undefined
  ) {
    return undefined;
  }
  let session;
  try {
    session = (await records.read(chatId)).chat.sessions.find(
      (each) => each.id === sessionId,
    );
  } catch {
    return undefined;
  }
  const layouts = (session?.messages ?? []).flatMap((message) =>
    message.parts.filter(
      (each) =>
        each.type === "data-groupLayout" || each.type === "data-turnEndLayout",
    ),
  );
  const part = layouts.at(-1);
  if (
    part?.type !== "data-groupLayout" &&
    part?.type !== "data-turnEndLayout"
  ) {
    return undefined;
  }
  const everUp = new Set(
    layouts.flatMap((each) =>
      each.data.sides.flatMap((side) =>
        side.tabs.filter((tab) => tab.isUp === true).map((tab) => tab.address),
      ),
    ),
  );
  const reopenable = part.data.sides
    .flatMap((side) => side.tabs)
    .filter((tab) => tab.isThisChat !== true && REOPENABLE.has(tab.kind));
  const here = await resolveWorkspaceFilePaths({
    chatId,
    filePaths: reopenable
      .filter((tab) => tab.kind !== "website")
      .map((tab) => tab.address),
  });
  // Tabs on one address are one, Instrument's only if every one of them was.
  const byAddress = new Map<string, LeftOpenTab>();
  for (const tab of reopenable) {
    const address =
      (tab.kind === "website" ? undefined : here.get(tab.address)) ??
      tab.address;
    const kept = byAddress.get(address);
    const byAgent =
      tab.byAgent === true && (kept === undefined || kept.byAgent === true);
    byAddress.set(address, {
      address,
      ...(byAgent ? { byAgent } : {}),
      ids: [...(kept?.ids ?? []), tab.id],
      ...(everUp.has(tab.address) ? { wasUp: true } : {}),
      kind: tab.kind,
      title: kept?.title ?? tab.title,
    });
  }
  const tabs = [...byAddress.values()];
  const chatTab = part.data.sides
    .flatMap((side) => side.tabs)
    .find((tab) => tab.isThisChat === true)?.id;
  return tabs.length === 0
    ? undefined
    : {
        at: new Date(part.metadata.createdAt),
        ...(chatTab === undefined ? {} : { chatTab }),
        tabs,
      };
}
