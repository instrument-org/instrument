import { type AttachedItem } from "@/client/components/prompt-input";
import { type SentFirst } from "@/client/components/task/pending-prompts";
import { aboutDraft } from "@/client/components/toast-leads";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { draftSnapshotsAtom } from "@/client/atoms/prompt-value";
import {
  claimDraftAgainAtom,
  claimDraftAtom,
  createDraftAtom,
  draftsAtom,
  releaseDraftAtom,
  removeDraftAtom,
} from "@/client/drafts/store";
import {
  claimTook,
  type Draft,
  isOnItsWay,
  isUntouched,
} from "@/shared/drafts";
import { type useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { LOADER_DELAY_MS } from "@/client/components/ui/delayed";
import {
  askAcrossRuns,
  holdSendsUntilOpened,
  sendAcrossRuns,
} from "@/client/lib/message-sends";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import {
  type ChatId,
  type FileUpload,
  type LayoutRead,
  type ListedAt,
  type SessionMessageDataPart,
  StoreId,
} from "@instrument-org/workspace/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import ms from "ms";
import { useEffect, useRef, useState } from "react";
import { finishBeforeLeaving } from "@/client/lib/before-leaving";
import { logger } from "@/client/lib/logger";
import { spokenMessage, toast } from "@/client/lib/toast";
import { ulid } from "ulid";

import { draftName, type Project } from "./chats";
import { type BrowserTabsHandle } from "./browser-tabs";
import { pageToChat, pagesForChat } from "./draft-band";
import { draftLinksOf, withDraftLinks } from "@/shared/window/draft-links";
import { asksPart } from "@/shared/window/asks-part";
import { paintChatRow } from "./chat-list-query";
import { stagedAsksAtom, useStagedAskActions } from "./staged-asks";
import { projectPageOf } from "@/shared/window/tab-model";
import { useTurnDownProjectOffer } from "./use-set-chat-project";
import { type useWindowTabs } from "./window-tabs";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { chatHref, newChatHref } from "@/shared/window/window-href";
import { writeInWordsFromLink } from "./words-from-link";

/** How long a chat just started from a draft is marked as arriving in the inbox; the row's own motion is shorter. */
const CHAT_ARRIVAL_MS = ms("3 seconds");

/** What the composer hands over to start the chat. */
export interface DraftSend {
  /** Waited for before the message goes, which fails with them. */
  files?: FileUpload.Input[] | Promise<FileUpload.Input[] | undefined>;
  folders?: { path: string }[];
  /** The files and folders as the box showed them, for the chat to draw from the press. */
  items?: readonly AttachedItem[];
  modelChoice?: ModelChoice | undefined;
  modelURI: AIGatewayModelURI.Type;
  prompt: string;
  /** Another of the person's computers to run the chat's first turn, on the model it lists. */
  runOn?: {
    /** What was chosen for `model` there. */
    choice?: ModelChoice;
    device: string;
    model?: {
      connection?: string;
      id: string;
      name: string;
      provider: string;
    };
  };
  /** What the draft keeps as its words, where `prompt` was filled in for files sent with none. */
  words?: string;
}

/**
 * A draft's life around where it is written, in the Chat screen beside the
 * chat list: thrown away with a moment to take it back, and started as the
 * chat it is for.
 */
export function useDrafts({
  browser,
  chatTitles,
  folders,
  draftContext,
  isOpen,
  layoutOf,
  openDraftInChat,
  saveSentModelURI,
  projects,
  windowTabs,
}: {
  /** The window's browser, which opens the pages a draft names right after its chat's tab at the send. */
  browser: BrowserTabsHandle | null;
  /** Each chat's title, for a chat a draft names. */
  chatTitles: ReadonlyMap<ChatId, string>;
  /** The folders the window reaches, for how the agent reaches a file an ask is on. */
  folders: Record<string, { path: string }>;
  /** What a draft has up beside it, read as its chat starts, with the tab it was written in. */
  draftContext: (
    draft: Draft,
    tabId: string | undefined,
    options?: { withPage?: boolean },
  ) => Promise<SessionMessageDataPart.ViewContextDataPart | undefined>;
  /** Whether what the window opens on is made; no chat starts before it is. */
  isOpen: boolean;
  /** The group of the tab a message goes from, as the chat reads it; see `layoutReadOf`. */
  layoutOf?: (tabId: string) => LayoutRead | undefined;
  /** Puts the tab up on the Chat screen writing a draft, beside the chat list. */
  openDraftInChat: (id: string) => void;
  /** Keeps the model a chat was started with as the one the next draft opens with. */
  saveSentModelURI: ReturnType<typeof useDefaultModelURI>[5];
  /** The projects, for the one the inbox stands in. */
  projects: Project[];
  windowTabs: Pick<ReturnType<typeof useWindowTabs>, "allTabs" | "replace">;
}) {
  const store = useStore();
  const drafts = useAtomValue(draftsAtom);
  const createDraft = useSetAtom(createDraftAtom);
  const removeDraft = useSetAtom(removeDraftAtom);
  const claimDraft = useSetAtom(claimDraftAtom);
  const claimDraftAgain = useSetAtom(claimDraftAgainAtom);
  const releaseDraft = useSetAtom(releaseDraftAtom);
  const setDraftSnapshots = useSetAtom(draftSnapshotsAtom);
  const queryClient = useQueryClient();
  const turnDownOffer = useTurnDownProjectOffer();
  const stagedAsks = useAtomValue(stagedAsksAtom);
  const { returnTo: returnAsks } = useStagedAskActions();
  const createMessage = useMutation(
    rpcClient.workspace.message.create.mutationOptions(),
  );
  // The chats whose first messages are on their way, by chat, with the
  // words and files each sent: the chat shows them from the press, and keeps
  // showing them until the send is answered and its own transcript has them.
  const [sent, setSent] = useState<ReadonlyMap<ChatId, SentWords>>(
    () => new Map(),
  );
  const settleSent = (
    chatId: ChatId,
    step: Partial<Omit<SentWords, keyof SentFirst>>,
  ) => {
    setSent((current) => {
      const was = current.get(chatId);
      if (was === undefined) {
        return current;
      }
      const next = { ...was, ...step };
      return next.isAnswered && next.isStored
        ? withoutKey(current, chatId)
        : new Map(current).set(chatId, next);
    });
  };
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // The tabs a chat is starting from, known at once: `startingIds` reaches
  // the next press only after a render, and a box that makes a draft per
  // press (Help's) names a new draft each time.
  const startingFrom = useRef(new Set<string>());
  // The tabs whose box has waited a moment for its chat to be made, as while
  // no run of the workspace's host is up: most are made too soon to say so.
  const [waitingTabIds, setWaitingTabIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // The drafts thrown away whose Undo is still on offer: out of Drafts, but
  // not deleted until the offer goes.
  const [discardingIds, setDiscardingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // The chat a draft just became, and the draft it was, for as long as
  // its row's arrival lasts.
  const [arrived, setArrived] = useState<{
    chatId: ChatId;
    draftId: string;
  }>();
  useEffect(() => {
    if (arrived === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setArrived(undefined);
    }, CHAT_ARRIVAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [arrived]);
  /** Brings a draft up to go on writing it, in the Chat screen beside the chat list. */
  const showDraft = (id: string) => {
    openDraftInChat(id);
  };
  /**
   * Makes a draft, filed under the project named and with words already in
   * it when a button handed some over, and brings it up where drafts are
   * written from where the tab stands (see `showDraft`).
   * Every ask is a new draft, beside the ones already open. `show` puts it
   * up somewhere else. The words are the app's own until the person changes
   * them (`isUntouched`), but where they typed them elsewhere (`isTyped`).
   */
  const startDraft = (
    projectId: string | undefined,
    words = "",
    {
      isTyped = false,
      show = showDraft,
    }: {
      isTyped?: boolean;
      show?: ((id: string) => void) | undefined;
    } = {},
  ) => {
    const now = Date.now();
    const draft: Draft = {
      createdAt: now,
      id: ulid(),
      ...(words === "" || isTyped ? {} : { prefilled: words }),
      ...(projectId ? { projectId } : {}),
      updatedAt: now,
      words,
    };
    createDraft(draft);
    show(draft.id);
    return draft.id;
  };
  /**
   * A draft a button hands over a line to, made at once since it has
   * something in it, filed under no project, put up by `show` when given.
   */
  const draftWith = (words = "", options?: Parameters<typeof startDraft>[2]) =>
    startDraft(undefined, words, options);
  /**
   * A new chat a link from outside asked for, with its words: a draft of its
   * own beside any already open, so nothing the person wrote is replaced,
   * filed under the project it names only when there is one by that id.
   * The words write in as the box takes the draft up. A link followed again
   * brings up the draft it made while that is untouched (`isUntouched`).
   */
  const draftFromLink = (words: string, projectId?: string) => {
    const project = projects.find((each) => each.id === projectId)?.id;
    const made = store
      .get(draftsAtom)
      .find(
        (draft) =>
          isUntouched(draft) &&
          draft.words === words &&
          draft.projectId === project &&
          !discardingIds.has(draft.id),
      );
    if (made !== undefined) {
      showDraft(made.id);
      return;
    }
    const id = startDraft(project, words);
    void writeInWordsFromLink(store, id, words);
  };
  // What a draft's composer held is kept only as long as the draft: a
  // composer unmounting keeps its snapshot as it goes, so a draft sent or
  // thrown away is pruned here, after that.
  const draftIds = drafts.map((draft) => draft.id).join("\n");
  useEffect(() => {
    const keep = new Set(draftIds.split("\n"));
    setDraftSnapshots((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([id]) => keep.has(id)),
      ),
    );
  }, [draftIds, setDraftSnapshots]);
  /**
   * Throws a draft away: its folder with what its composer held, and its
   * tabs. Answers once main has taken it away.
   */
  const deleteDraft = (id: string) => {
    // What was marked for it goes back to its file's Ask, to be sent another way.
    returnAsks({ draftId: id });
    return removeDraft(id);
  };
  /**
   * Throws a draft away on the person's say, from Drafts, with a moment to
   * take it back: it leaves Drafts at once, and it is deleted only once the
   * toast offering Undo is gone, or the window goes or the app quits first,
   * since nothing is left to offer Undo then. Undo puts it back in Drafts.
   */
  const discardDraft = (id: string) => {
    setDiscardingIds((current) => new Set(current).add(id));
    let isSettled = false;
    const settle = (keep: boolean) => {
      if (isSettled) {
        return undefined;
      }
      isSettled = true;
      leave();
      setDiscardingIds((current) => withoutId(current, id));
      if (!keep) {
        return deleteDraft(id);
      }
      return undefined;
    };
    const leave = finishBeforeLeaving(() => settle(false));
    const discarded = drafts.find((draft) => draft.id === id);
    toast("Deleted the draft", {
      ...aboutDraft((discarded && draftName(discarded)) ?? "New chat"),
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          void settle(true);
        },
      },
      onAutoClose: () => {
        void settle(false);
      },
      onDismiss: () => {
        void settle(false);
      },
    });
  };
  /**
   * Starts the chat the draft is for: what its composer sends (the words,
   * the files, the folders, the model) and its project as the first message,
   * with what its band shows as the context; then what the draft gathered
   * becomes the chat's tabs exactly as they are. The tab the draft was
   * written in opens the chat whole, the words sent standing in its
   * transcript from the press, and the chat's row arrives in the inbox
   * marked. A send that fails brings the draft back up with what it held.
   * `sentFrom` is the tab the draft was written in, which becomes its chat,
   * named by the screen sending it since a draft made in the same press is
   * not in the tab's address yet. `fromPage` is for a box on a page the tab
   * shows (Help, an app's page): the chat is then a step on in the tab's
   * history, so back goes to the page. `ready` is what the message waits
   * for, and fails with. `withPage` sends that page as what
   * the chat was started from.
   */
  const startChat = (
    id: string,
    send: DraftSend,
    sentFrom: string,
    {
      fromPage = false,
      ready,
      withPage = false,
    }: {
      fromPage?: boolean;
      ready?: Promise<unknown>;
      withPage?: boolean;
    } = {},
  ) => {
    // Read from the store rather than this render: a new chat's draft can be
    // made in the same press that sends it.
    const draft = store.get(draftsAtom).find((entry) => entry.id === id);
    if (
      !draft ||
      // Sent already, from another device or this computer's phone ask.
      isOnItsWay(draft) ||
      !isOpen ||
      startingIds.has(id) ||
      startingFrom.current.has(sentFrom)
    ) {
      return;
    }
    startingFrom.current.add(sentFrom);
    // Read at the press, while the draft's window and what its band has up
    // are still there to read; the window changes under it at once.
    // With the chips it showed, for the transcript to draw.
    const viewing = draftContext(draft, sentFrom, { withPage }).catch(
      () => undefined,
    );
    const layoutSent = layoutOf?.(sentFrom);
    // A send that fails brings a project's page back as that page.
    const sentFromTab = windowTabs.allTabs.find((tab) => tab.id === sentFrom);
    const pageSent =
      sentFromTab === undefined ? undefined : projectPageOf(sentFromTab);
    // Chosen here rather than by the workspace, so the window can be the
    // chat's before the chat exists.
    const sessionId = StoreId.newSessionId();
    // The window becomes the chat before this message has left, so anything
    // sent from it waits for this one to land first.
    const opened = holdSendsUntilOpened(sessionId);
    setStartingIds((current) => new Set(current).add(id));
    // The model chosen for the chat is the one the next draft opens with.
    saveSentModelURI(send.modelURI, send.modelChoice);
    // What was marked in files and moved to this draft goes as its asks.
    const marked = stagedAsks.filter((ask) => ask.destination?.draftId === id);
    const asks = asksPart(marked, folders);
    const waiting = setTimeout(() => {
      setWaitingTabIds((current) => new Set(current).add(sentFrom));
    }, LOADER_DELAY_MS);
    const stopWaiting = () => {
      clearTimeout(waiting);
      setWaitingTabIds((current) =>
        current.has(sentFrom) ? withoutId(current, sentFrom) : current,
      );
    };
    void (async () => {
      // The chat's record is made first, so the window never shows a chat
      // whose record is not there yet; it is a folder and a settings file,
      // so the press still feels immediate.
      let chatId: ChatId;
      const ensuring = {
        firstWords: send.prompt,
        ...(draft.projectId ? { project: draft.projectId } : {}),
        sessionId,
      };
      let listed: ListedAt | null | undefined;
      try {
        // The chat is the session's however often it is asked for.
        const ensured = await askAcrossRuns(() =>
          rpcClient.workspace.chats.ensure.call(ensuring),
        );
        chatId = ensured.id;
        listed = ensured.listed;
        // Known at once to the chat's screen, which asks for its session.
        queryClient.setQueryData(
          rpcClient.workspace.chats.session.queryKey({
            input: { id: chatId },
          }),
          { sessionId },
        );
      } catch (error) {
        opened();
        stopWaiting();
        startingFrom.current.delete(sentFrom);
        setStartingIds((current) => withoutId(current, id));
        toast.error("Couldn’t start the chat", { cause: error });
        return;
      }
      // Filed under its project before the tab turns into it, so the chat
      // never shows as one to offer a project to while the list catches up.
      if (listed !== undefined && ensuring.project !== undefined) {
        paintChatRow(queryClient, chatId, { project: ensuring.project }).landed(
          listed,
        );
      }
      // The project picked in the box answers the offer of the well the tab
      // sits in, before the tab shows the chat. With none picked, the offer
      // is still made.
      if (ensuring.project !== undefined) {
        turnDownOffer(chatId, ensuring.project, (tab) => tab.id === sentFrom);
      }
      // The draft is claimed for its chat before anything is written to the
      // chat: from here it is the message on its way rather than a draft to
      // list or a reply in the chat, and its file names the chat, since the
      // message naming the draft is what says it was sent and a launch after
      // a crash finds that message by the chat the draft names. A draft whose
      // file cannot be written is still sent; what is lost is the chance to
      // finish the send later. The words go with the claim, and the composer
      // sending them dropped what it had waiting to be written.
      const claimedAt = Date.now();
      const words = send.words ?? send.prompt;
      await claimDraft({ at: claimedAt, chatId, id, words }).catch(
        () => undefined,
      );
      // Claimed elsewhere first (another computer, a phone's ask sent here):
      // that send is the draft's message, and the chat made for this one goes.
      const claimed = store.get(draftsAtom).find((entry) => entry.id === id);
      if (
        claimed !== undefined &&
        isOnItsWay(claimed) &&
        !claimTook(claimed, { at: claimedAt, chatId })
      ) {
        opened();
        stopWaiting();
        startingFrom.current.delete(sentFrom);
        setStartingIds((current) => withoutId(current, id));
        void trashIfEmpty(chatId, sessionId);
        return;
      }
      setSent((current) =>
        new Map(current).set(chatId, {
          isAnswered: false,
          isStored: false,
          items: send.items,
          words: send.prompt,
        }),
      );
      // The tab the draft was written in is the chat from here, in place,
      // where back does not go to the draft it was, only to a page the box
      // was on. Each web page the draft
      // names by its address, and no tab of its group shows, opens beside
      // it, behind (`pageToChat`).
      stopWaiting();
      turnTab(sentFrom, chatHref(chatId), { push: fromPage });
      const openTabs: string[] = [];
      const chatTab = windowTabs.allTabs.find((tab) => tab.id === sentFrom);
      if (chatTab?.group !== undefined) {
        const { group } = chatTab;
        const own = windowTabs.allTabs.filter((tab) => tab.group === group);
        const pages = pagesForChat(draft, own);
        openTabs.push(
          ...own.flatMap((tab) =>
            tab.kind === "page" && tab.url ? [tab.url] : [],
          ),
          ...(browser === null ? [] : pages),
        );
        for (const url of pages.toReversed()) {
          pageToChat({ browser, chatTab: sentFrom, url });
        }
      }
      // Each send settles on its own: the mutation observer follows only the
      // latest call, so callbacks handed to it would be lost for a draft sent
      // while another was still on its way.
      const message = {
        ...(asks ? { asks } : {}),
        folders: send.folders,
        fromDraft: id,
        id: chatId,
        ...(layoutSent ? { layout: layoutSent } : {}),
        modelChoice: send.modelChoice ?? null,
        modelURI: send.modelURI,
        prompt: send.prompt,
        ...(draft.projectId ? { project: draft.projectId } : {}),
        ...(send.runOn ? { runOn: send.runOn } : {}),
      };
      let failed: { error: unknown } | undefined;
      try {
        await ready;
        const opening = {
          ...message,
          files: await send.files,
          // A context that cannot be gathered is a chat told less, not a
          // chat that never starts: the send goes on without it.
          viewing: withDraftLinks(await viewing, draftLinksOf(draft), {
            chatTitle: (chat) => chatTitles.get(chat),
            opened: openTabs,
            screen: "home",
          }),
        };
        await sendAcrossRuns({
          claimAgain: () => claimDraftAgain({ chatId, id, words }),
          isStored: () => hasMessage(chatId, sessionId),
          send: () => createMessage.mutateAsync(opening),
        });
      } catch (error) {
        failed = { error };
      }
      if (failed) {
        releaseDraft(id);
        turnTab(sentFrom, newChatHref(id, { project: pageSent }));
        setSent((current) => withoutKey(current, chatId));
        toast.error("Couldn’t start the chat", {
          cause: failed.error,
          description: spokenMessage(failed.error, ["FILE_NOT_FOUND"]),
        });
        void trashIfEmpty(chatId, sessionId);
      }
      opened();
      startingFrom.current.delete(sentFrom);
      setStartingIds((current) => withoutId(current, id));
      if (failed) {
        return;
      }
      // The message naming this draft is written by now, which marked the
      // draft sent: it stays, asks and folder and all, until the turn the
      // message started ends, so a Stop before any answer gives it back.
      setArrived({ chatId, draftId: id });
      settleSent(chatId, { isAnswered: true });
    })();
  };
  /** A tab sent to another address in place, its history's step replaced, or with `push` a step added. */
  const turnTab = (
    tabId: string,
    href: string,
    { push = false }: { push?: boolean } = {},
  ) => {
    const router = getGroupTabRouter(tabId);
    if (router) {
      if (push) router.history.push(href);
      else router.history.replace(href);
      return;
    }
    const tab = windowTabs.allTabs.find((entry) => entry.id === tabId);
    if (tab?.kind === "screen") {
      windowTabs.replace(tabId, { ...tab, history: undefined, href });
      return;
    }
    // Seen once on a test Mac and never reproduced: the chat was made and
    // answered while its tab stayed on New Tab. Said in the log so a report
    // shows whether this is the way it happens.
    logger.warn("Couldn’t turn the tab into the chat", {
      href,
      tab: tab?.kind ?? "gone",
    });
  };
  return {
    arrivedId: arrived?.chatId,
    discardDraft,
    discardingIds,
    draftFromLink,
    draftWith,
    sent,
    /** The chat's own transcript has the words it was started with. */
    sentStored: (chatId: ChatId) => {
      settleSent(chatId, { isStored: true });
    },
    startChat,
    startingIds,
    waitingTabIds,
  };
}

/** What a chat being started sent, and what has come back of it. */
interface SentWords extends SentFirst {
  /** The send was answered, so the chat's record files it. */
  isAnswered: boolean;
  /** The chat's own transcript has the message. */
  isStored: boolean;
}

function withoutId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(ids);
  next.delete(id);
  return next;
}

function withoutKey<K, T>(map: ReadonlyMap<K, T>, key: K): ReadonlyMap<K, T> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

/** Whether the chat a first send made has a message. */
async function hasMessage(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  const messages = await rpcClient.workspace.message.list.call({
    id: chatId,
    sessionId,
  });
  return messages.length > 0;
}

/**
 * Takes away the chat a first send made before failing, once it is sure the
 * send stored nothing in it: the draft is back in its tab, so the chat would
 * otherwise sit in the list with no words.
 */
async function trashIfEmpty(chatId: ChatId, sessionId: StoreId.Session) {
  try {
    if (!(await hasMessage(chatId, sessionId))) {
      await rpcClient.workspace.chats.discard.call({
        id: chatId,
        unsent: true,
      });
    }
  } catch (error) {
    logger.error("Couldn’t take away the chat a failed send left", error);
  }
}
