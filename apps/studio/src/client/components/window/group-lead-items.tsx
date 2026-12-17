import { type WindowTab } from "@/shared/window/window-tab";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@/client/components/ui/context-menu";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import { type ChatId } from "@instrument-org/workspace/client";

import { ChatTabItems, useListedChat } from "./chat-tab-menu";
import { useDeleteChat } from "./delete-chat";
import { useFrontTabActions } from "./tab-actions";
import { chatOfTab } from "@/shared/window/tab-model";
import { useWindowTabsChange } from "./window-tabs";

/**
 * What a page's or file's menu offers that acts on its guest as drawn, which
 * a group not on screen has none of.
 */
const ON_SCREEN_ONLY = new Set(["find", "print", "reload"]);

/**
 * The items of the tab a group's row is named for, at the head of the row's
 * menu (`GroupRowMenu`), under the title the row shows: a chat's own menu
 * (`ChatTabItems`), or a page's or file's actions as the command menu has
 * them (`useFrontTabActions`). Archiving or deleting the chat closes its
 * tab, as its tab's menu does. Nothing for a tab that is none of these (a
 * new chat, Settings, a folder).
 */
export function GroupLeadItems({
  isOnScreen,
  keepFocus,
  onRenameChat,
  tab,
  title,
}: {
  /** Whether the group is up, whose page or file can be found in or printed as drawn. */
  isOnScreen: boolean;
  keepFocus: () => void;
  /** Opens the field the row renames the lead chat in. */
  onRenameChat: () => void;
  tab: WindowTab;
  /** What the row's first line says. */
  title: string;
}) {
  const chat = chatOfTab(tab);
  return chat === undefined ? (
    <TabLeadItems isOnScreen={isOnScreen} tab={tab} title={title} />
  ) : (
    <ChatLeadItems
      chatId={chat}
      onRename={() => {
        keepFocus();
        onRenameChat();
      }}
      tabId={tab.id}
      title={title}
    />
  );
}

function ChatLeadItems({
  chatId,
  onRename,
  tabId,
  title,
}: {
  chatId: ChatId;
  onRename: () => void;
  tabId: string;
  title: string;
}) {
  const change = useWindowTabsChange();
  const deleteChat = useDeleteChat();
  if (!useListedChat(chatId)) {
    return null;
  }
  const closeTab = () => {
    change("closeTab", tabId);
  };
  return (
    <>
      <LeadLabel title={title} />
      <ChatTabItems
        chatId={chatId}
        components={contextMenuComponents}
        onArchived={closeTab}
        onDelete={(chat) => {
          deleteChat(chat, { onDeleted: closeTab });
        }}
        onRename={onRename}
        tabKeepsBookmark={false}
      />
      <ContextMenuSeparator />
    </>
  );
}

function TabLeadItems({
  isOnScreen,
  tab,
  title,
}: {
  isOnScreen: boolean;
  tab: WindowTab;
  title: string;
}) {
  const front = useFrontTabActions({ chats: [], tab, title });
  const actions = (front?.actions ?? []).filter(
    (action) => isOnScreen || !ON_SCREEN_ONLY.has(action.id),
  );
  if (actions.length === 0) {
    return null;
  }
  return (
    <>
      <LeadLabel title={title} />
      {actions.map((action) => (
        <ContextMenuItem key={action.id} onSelect={action.run}>
          {action.icon}
          {action.label}
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
    </>
  );
}

function LeadLabel({ title }: { title: string }) {
  return (
    <ContextMenuLabel className="truncate px-2 pt-1.5 pb-1 text-xs font-normal text-muted-foreground">
      {title}
    </ContextMenuLabel>
  );
}
