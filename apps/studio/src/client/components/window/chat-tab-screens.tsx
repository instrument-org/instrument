import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { wakeOnly } from "@/client/lib/wake-only-areas";
import { type ChatId } from "@instrument-org/workspace/client";

import { BrowserBesideButton } from "./browser-beside-button";
import { ChatFilesButton } from "./chat-files-button";
import { ChatHeader } from "./chat-header";
import { useListedChat } from "./chat-tab-menu";
import { ChatOpening } from "./chat-loading";
import { ChatScreen } from "./chat-screen";
import { useGroupTab } from "./group-tab";
import { NewChatView } from "./new-chat-view";
import { useShell } from "./shell-context";
import { useSidePanel } from "./side-panel-state";

/**
 * A chat in a tab of a group, as its route draws it: the conversation, with
 * its head over it.
 * Every tab in the group goes with each message, so none of them is a chip
 * to leave out. It marks itself read whenever it is on screen, on either
 * side of a split, and takes the caret only on the side with the keyboard.
 */
export function GroupChatScreen({ chatId }: { chatId: ChatId }) {
  const groupTab = useGroupTab();
  const shell = useShell();
  const isActive = useIsActiveTab();
  const tabId = groupTab?.id;
  const hasKeyboard = groupTab?.hasKeyboard ?? true;
  const isShown = groupTab?.isShown ?? true;
  return (
    <div className="absolute inset-0 flex flex-col">
      <ChatTabHead chatId={chatId} key={chatId} />
      <div className="relative min-h-0 flex-1" ref={wakeOnly}>
        <ChatOpening key={chatId}>
          <ChatScreen
            chatId={chatId}
            isUp={isActive && isShown}
            {...(tabId === undefined
              ? {}
              : { layoutContext: () => shell.layoutContext(tabId) })}
            onGone={() => {
              groupTab?.close();
            }}
            sendContext={() =>
              shell.sendContext({
                chatId,
                ...(tabId === undefined ? {} : { tabId }),
              })
            }
            onSentStored={() => {
              shell.sentStored(chatId);
            }}
            sentPrompt={shell.sentWords(chatId)}
            takesCaret={isActive && hasKeyboard}
          />
        </ChatOpening>
      </div>
    </div>
  );
}

/**
 * The head over a chat in its tab: the project it is in, whose press opens
 * the project's page, its title, which renames it, and the caret that opens
 * its menu at the left, and Browser at the right.
 */
function ChatTabHead({ chatId }: { chatId: ChatId }) {
  const groupTab = useGroupTab();
  const shell = useShell();
  const chat = useListedChat(chatId);
  const sidePanel = useSidePanel(groupTab?.group);
  return (
    <ChatHeader
      chat={chat}
      onArchived={() => {
        groupTab?.close();
      }}
      onDeleted={() => {
        groupTab?.close();
      }}
      onNewProject={(name) => {
        shell.onNewProject(chatId, name);
      }}
      onSetProject={(next) => {
        shell.setChatProject(chatId, next);
      }}
      onOpenProject={shell.openProject}
      onShowChats={sidePanel.showChats}
      projects={shell.projects}
      trailing={
        <>
          <ChatFilesButton chatId={chatId} />
          <BrowserBesideButton />
        </>
      }
    />
  );
}

/**
 * A new chat in a tab of a group, as its route draws it: the zero state,
 * writing into the draft its address names once it has words, and the page
 * of the project its address names.
 */
export function GroupNewChatScreen({
  draftId,
  projectPage,
}: {
  draftId?: string;
  projectPage?: string;
}) {
  const groupTab = useGroupTab();
  const isActive = useIsActiveTab();
  const tabId = groupTab?.id ?? "";
  const group = groupTab?.group;
  const hasKeyboard = groupTab?.hasKeyboard ?? true;
  return (
    <div className="absolute inset-0 flex flex-col" ref={wakeOnly}>
      <NewChatView
        draftId={draftId}
        ensureGroup={() => group ?? ""}
        isCentered
        isPaneShown={false}
        onOpenBeside={() => undefined}
        projectPage={projectPage}
        tabId={tabId}
        takesCaret={isActive && hasKeyboard}
      />
    </div>
  );
}
