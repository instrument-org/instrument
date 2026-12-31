import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { ProjectLead } from "@/client/components/toast-leads";
import { draftSnapshotsAtom } from "@/client/atoms/prompt-value";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { useChatNote } from "@/client/components/billing/chat-note";
import {
  ComputerPicker,
  useComputerChoice,
  useModelPickerThere,
} from "@/client/components/computer-picker";
import {
  onlyHereName,
  onlyHereNote,
} from "@/client/components/transcript/turn-elsewhere";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import {
  noteHttpsByDefault,
  noteTypedPage,
} from "@/client/hooks/use-browser-history";
import { AnimatedOutlineBrandIconGlyph } from "@/client/components/brand-icon";
import { APPS_HREF, BROWSER_HREF } from "@/shared/window/window-tab";
import { useFilesStartHref } from "@/client/hooks/use-files-start-href";
import {
  itemsOf,
  useDraftStaging,
  useFolderItems,
} from "@/client/components/draft-staging";
import { fileHref, folderHref, missingPathHref } from "@/shared/computer-href";
import {
  PromptInput,
  type PromptInputRef,
} from "@/client/components/prompt-input";
import {
  bindNewChatBoxAtom,
  draftInNewChatBox,
  dropNewChatWordsAtom,
  makeNewChatDraftAtom,
  newChatBoxesAtom,
  newChatWordsKey,
  pickedNewChatProject,
  pickNewChatProjectAtom,
  settleMadeDraft,
} from "@/client/drafts/new-chat-box";
import { cancelWords } from "@/client/drafts/settle-words";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import {
  applyDraftOpsAtom,
  draftsAtom,
  draftsLoadedAtom,
  updateDraftAtom,
} from "@/client/drafts/store";
import { type Draft, holdsSomething, isOnItsWay } from "@/shared/drafts";
import { omit } from "radashi";
import { cn, commandKeyHeld, osConventions } from "@/client/lib/utils";
import {
  locateTypedPath,
  toastMissedPath,
  typedPathHere,
} from "@/client/lib/locate-typed-path";
import { type TypedPath } from "@/shared/typed-path";
import { projectCommand } from "@/client/lib/app-commands";
import { webSearchUrl } from "@/shared/resolve-url-or-search";
import { toast } from "@/client/lib/toast";
import { noteNewTabLeft } from "@/client/components/task/use-arrival-from-new-tab";
import { targetOfAddress } from "@/shared/bookmark-address";
import { hrefOfTarget } from "@/client/bookmarks/open-address";
import { APP_NAME } from "@instrument-org/shared";
import { useRouter } from "@tanstack/react-router";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import {
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { AskPills } from "./ask-pills";
import { type Project } from "./chats";
import { deletedHere } from "./use-delete-project";
import { NewChatProjectButton } from "./new-chat-project-button";
import { projectColor } from "./project-colors";
import { ProjectPageHead, ProjectPageParts } from "./project-page";
import { liveProject } from "./project-wells";
import { newChatHref } from "@/shared/window/window-href";
import { projectTint } from "./project-tint";
import { includedItemsOf } from "./draft-context";
import { DraftLinkChips } from "./draft-link-chips";
import { draftLinksOf, withChatAttached } from "@/shared/window/draft-links";
import { useShell } from "./shell-context";
import { unfileDraftAtom } from "./unfiled-drafts";
import { useGroupTab } from "./group-tab";
import { useFieldPages } from "./known-pages";
import {
  boxApp,
  boxOpens,
  type BoxOpens,
  boxPageRows,
  type BoxRow,
  boxRowKey,
  boxRows,
  boxSearchWords,
  holdsChip,
  siteToComplete,
} from "./new-tab-box";
import { NewTabNoticeRow, useNewTabNotice } from "./new-tab-notice";
import { NewTabPageList } from "./new-tab-page-list";
import { SetUpAppsLine } from "./set-up-apps-line";
import { WindowContext } from "./context";
import { useOpenPageTab } from "./open-page-tab";
import { type PageRow } from "./page-rows";
import { useComposerAsks } from "./staged-asks";
import { glintingNewChatTabsAtom, useWindowTabs } from "./window-tabs";

/** Where a new tab's box stops growing: a share of the window's height. */
const NEW_TAB_COMPOSER_MAX_HEIGHT = "min(400px, 45vh)";

/**
 * A new chat, written in its tab group: the room a chat would have, with the
 * chat's own composer and nothing made until something is written in it.
 * Filling the group, it opens as a new chat did in 1.0: the composer at the
 * middle, under the Instrument mark and a line, a pale glint crossing it
 * once as a new tab or New is asked for over an empty new tab. At a
 * project's page's address it is that page: the project's head over the
 * composer and its instructions, chats and files under it
 * (`project-page.tsx`), filing what is sent under the project with no way to
 * pick another. A new tab stays one whatever project its box picks, which
 * shows only on the Project button. In the column beside the group's tabs,
 * the composer is at the foot. The draft its first words make is named in the tab's address, so a
 * draft opened from the side panel's Drafts comes up here. What it carries besides its words
 * is what a chat's composer carries: its group's tabs and what the person
 * attached. Its title and menu are the chat's tab's.
 *
 * Its draft is its tab's, kept however empty it gets while the tab is open;
 * closing the tab, or its group, throws away one emptied of everything. The
 * tab's address names the draft only while it holds something, so a tab
 * emptied of what was written in it is a blank new tab to every rule that
 * reads the address (`isHomeTab`).
 */
export function NewChatView({
  draftId,
  ensureGroup,
  isCentered,
  isPaneShown,
  onOpenBeside,
  projectPage,
  tabId,
  takesCaret,
}: {
  /** The draft the tab's address names, if it names one. */
  draftId: string | undefined;
  /** The group the new chat's tabs are kept under, making its draft first when it has none. */
  ensureGroup: () => string;
  /** Whether it fills its group, with the composer at the middle rather than at the foot. */
  isCentered: boolean;
  /** Whether the side panel shows the draft's tab up, where its tabs stand as a strip rather than as chips. */
  isPaneShown: boolean;
  /** Brings the side panel up for something just opened into it. */
  onOpenBeside: (group: string) => void;
  /** The project whose page this is, as the tab's address names it. */
  projectPage?: string | undefined;
  tabId: string;
  /** Whether its composer takes the caret: while nothing beside it has a field of its own. */
  takesCaret: boolean;
}) {
  const shell = useShell();
  const router = useRouter();
  const windowTabs = useWindowTabs();
  const filesHref = useFilesStartHref();
  const drafts = useAtomValue(draftsAtom);
  const draftsLoaded = useAtomValue(draftsLoadedAtom);
  const store = useStore();
  const boxes = useAtomValue(newChatBoxesAtom);
  const bindBox = useSetAtom(bindNewChatBoxAtom);
  const makeDraft = useSetAtom(makeNewChatDraftAtom);
  const dropNewChatWords = useSetAtom(dropNewChatWordsAtom);
  const updateDraft = useSetAtom(updateDraftAtom);
  const applyDraftOps = useSetAtom(applyDraftOpsAtom);
  const snapshots = useAtomValue(draftSnapshotsAtom);
  const setSnapshots = useSetAtom(draftSnapshotsAtom);
  const inputRef = useRef<PromptInputRef>(null);
  const draft = draftInNewChatBox(drafts, boxes, tabId);
  // What stops a chat on the account its model runs on, said before the
  // first message rather than after it, and the trial's last day. The other
  // quiet notes belong to a chat under way.
  const chatNote = useChatNote({
    isAgentRunning: false,
    messages: [],
    modelURI: shell.defaultModelURI,
  });
  // What was marked in files and moved here, which shows as pills and is
  // enough to send.
  const markedCount = useComposerAsks({ draftId: draft?.id }).length;
  const boundId = boxes[tabId]?.draftId ?? null;
  const key = { scope: "newChat" as const, tabId };
  const computerChoice = useComputerChoice(key);
  // The model a message for another computer runs on there.
  const modelPickerThere = useModelPickerThere({
    choice: computerChoice,
    ownURI: shell.defaultModelURI,
  });
  const modelThere = modelPickerThere.model;
  const workspaceFolder = useWorkspaceFolder();
  // A file or folder the box takes that is only on this computer, which
  // another computer can't be sent.
  const onlyHere =
    computerChoice.sendsOn === undefined || workspaceFolder === undefined
      ? undefined
      : onlyHereName(draft, workspaceFolder);
  const glints = useAtomValue(
    useMemo(
      () => selectAtom(glintingNewChatTabsAtom, (ids) => ids.get(tabId)),
      [tabId],
    ),
  );
  const endGlint = () =>
    store.set(glintingNewChatTabsAtom, (ids) => withoutTab(ids, tabId));
  useEffect(
    () => () =>
      store.set(glintingNewChatTabsAtom, (ids) => withoutTab(ids, tabId)),
    [store, tabId],
  );

  /** The draft the address stopped naming as it was emptied, which the box goes on writing into. */
  const unnamed = useRef<null | string>(null);
  // The address says which draft is written here: one arriving there (from
  // a window expanded, from Drafts, from back) is taken up, its words and
  // what was attached to it put in the box, and an address naming none
  // starts a new chat with an empty box. A draft made here is named in the
  // address as it is made, and is already the one the box writes into. The box is read as it stands now rather than
  // as this render saw it, since these effects change it.
  const followAddress = useEffectEvent(() => {
    if (!draftsLoaded) {
      return;
    }
    const named = drafts.find(
      (entry) => entry.id === draftId && !isOnItsWay(entry),
    );
    const next = named?.id ?? null;
    const bound = store.get(newChatBoxesAtom)[tabId]?.draftId ?? null;
    if (next === bound || (next === null && bound === unnamed.current)) {
      return;
    }
    bindBox({ draftId: next, tabId });
    const kept = named ? snapshots[named.id] : undefined;
    inputRef.current?.swapIn({
      items: kept?.items ?? itemsOf(named),
      prompt: named?.words ?? "",
    });
  });
  // Only as the address changes, and once main has read the drafts, before
  // which the draft the address names may only be unread.
  useLayoutEffect(() => {
    followAddress();
  }, [draftId, draftsLoaded, tabId]);
  // The address names the box's draft while it holds something and drops
  // it once emptied, the box writing into it still (`unnamed`, which
  // `followAddress` keeps), so what next goes in lands in the same draft
  // and names it again. Read from the store, as `followAddress` may have
  // just moved the box; a draft on its way is the send's to move.
  const nameWhileHeld = useEffectEvent(() => {
    const bound = store.get(newChatBoxesAtom)[tabId]?.draftId ?? null;
    const held = store.get(draftsAtom).find((entry) => entry.id === bound);
    if (held === undefined || isOnItsWay(held)) {
      return;
    }
    const holds = holdsSomething(held);
    const unnames = !holds && draftId === held.id;
    const names = holds && draftId === undefined && unnamed.current === held.id;
    if (!unnames && !names) {
      return;
    }
    unnamed.current = unnames ? held.id : null;
    getGroupTabRouter(tabId)?.history.replace(
      newChatHref(unnames ? undefined : held.id, { project: projectPage }),
    );
  });
  useEffect(() => {
    nameWhileHeld();
  }, [draft, draftId]);
  // What the box held besides its words (a picture's own preview among it)
  // is kept with the draft as the box lets go of it, so this screen shows it
  // again as it was. A draft sent from here keeps nothing of the box, which
  // the send emptied: it comes back, if its message is taken back, as its
  // record has it.
  useLayoutEffect(() => {
    if (boundId === null) {
      return;
    }
    const input = inputRef.current;
    return () => {
      const bound = store.get(draftsAtom).find((entry) => entry.id === boundId);
      const kept = input?.snapshot();
      if (bound !== undefined && isOnItsWay(bound)) {
        setSnapshots((current) => omit(current, [boundId]));
      } else if (kept) {
        setSnapshots((current) => ({ ...current, [boundId]: kept }));
      }
    };
  }, [boundId, setSnapshots, store]);
  // The draft sent from here is the chat on its way, so the box lets go of
  // it as the tab moves to the chat, and a new chat here starts empty.
  useEffect(
    () => () => {
      const sent = draftInNewChatBox(
        store.get(draftsAtom),
        store.get(newChatBoxesAtom),
        tabId,
      );
      if (sent !== undefined && isOnItsWay(sent)) {
        bindBox({ draftId: null, tabId });
      }
    },
    [bindBox, store, tabId],
  );
  /** The draft this screen last sent, whose being on its way is its own send's. */
  const sentHere = useRef<string | undefined>(undefined);
  // The draft the box writes into, gone from under it: thrown away
  // elsewhere (another device, a file manager), or sent from another
  // device. The box follows the folder, which is the record: it empties and
  // writes into nothing, and the tab's address names no draft, so the words
  // never come back as a second draft or a second chat.
  const followElsewhere = useEffectEvent(() => {
    if (!draftsLoaded || boundId === null) {
      return;
    }
    const bound = drafts.find((entry) => entry.id === boundId);
    const isSentElsewhere =
      bound !== undefined &&
      isOnItsWay(bound) &&
      sentHere.current !== bound.id &&
      // Sent by the window as it opened this tab (`startChatWith`).
      !shell.startingIds.has(bound.id);
    if (bound !== undefined && !isSentElsewhere) {
      return;
    }
    cancelWords(newChatWordsKey(tabId));
    inputRef.current?.swapIn({ items: [], prompt: "" });
    bindBox({ draftId: null, tabId });
    unnamed.current = null;
    if (draftId === boundId) {
      getGroupTabRouter(tabId)?.history.replace(
        newChatHref(undefined, { project: projectPage }),
      );
    }
    if (isSentElsewhere) {
      toast.info("Draft sent from another device");
    }
  });
  useEffect(() => {
    followElsewhere();
  }, [drafts, boundId, draftsLoaded]);
  // As the screen goes (its group switched away from, its tab closed), words
  // typed a moment before are written now, ahead of the composer's own
  // write as it goes: a draft they make is named in the tab's address as it
  // is made (`makeNewChatDraftAtom`), so the screen comes back with them.
  // The router has stopped following its address by now, so it is told.
  const nameAsItGoes = useEffectEvent(() => {
    if (settleMadeDraft(store, tabId) !== undefined) {
      void router.load();
    }
  });
  useEffect(
    () => () => {
      nameAsItGoes();
    },
    [],
  );

  // The tab up on the other side: the attached file or folder it shows has
  // its chip raised.
  const up = isPaneShown ? undefined : windowTabs.besideOf(tabId);
  const shownPath = up ? includedItemsOf(up, null, [])?.[0]?.path : undefined;

  const staging = useDraftStaging({
    apply: (ops) => {
      void applyDraftOps(ops);
    },
    // A paste is on disk the moment it arrives, so it makes the draft.
    draftFor: (make) => draft?.id ?? (make ? makeDraft({ tabId }) : undefined),
    input: inputRef,
  });
  useFolderItems({ draft, input: inputRef, staging });

  // A project's page is around its box and files what is sent under it; a
  // new tab's box shows the project it picked on its Project button alone.
  // Both read a project as the picker does (`liveProject`): a folded-in id
  // as the project it went into, a deleted one as none.
  const pageOf =
    projectPage === undefined
      ? undefined
      : liveProject(projectPage, shell.projects);
  const pickedId = pickedNewChatProject(draft, boxes[tabId]);
  const picked =
    projectPage === undefined && pickedId !== undefined
      ? liveProject(pickedId, shell.projects)
      : undefined;
  const pickProject = useSetAtom(pickNewChatProjectAtom);
  const unfileDraft = useSetAtom(unfileDraftAtom);
  /**
   * A new tab's chat filed under a project from its Project button, or taken
   * out of the one it is under.
   */
  const fileUnder = (project: Project | undefined) => {
    const next = project?.id;
    pickProject({ projectId: next, tabId });
    if (draft) {
      updateDraft({
        id: draft.id,
        update: ({ projectId: _was, ...current }) => ({
          ...current,
          ...(next === undefined ? {} : { projectId: next }),
        }),
      });
    }
  };

  // Once the projects are read, a page whose project was deleted turns
  // into a new tab with no project, its draft and words kept, and one of a
  // folded-in id into the page of the project it went into; a new tab's
  // pick follows the same way. Undo of the delete leaves the tab as it
  // turned, with its draft filed under the project again (`useRefileDrafts`).
  const projectsRead = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).isSuccess;
  const queryClient = useQueryClient();
  const restoreProject = useMutation({
    mutationFn: (project: Project) =>
      rpcClient.workspace.projects.restore.call({ projectId: project.id }),
    onError: (error, project) => {
      toast.error("Couldn’t restore the project", {
        cause: error,
        line: project.name,
      });
    },
    onSuccess: () => void refreshProjects(queryClient),
  });
  /**
   * A project deleted elsewhere (another window, another computer) while its
   * page is up, said as a delete here says it, with an Undo that puts the
   * project back: what went to the Trash with it is in that computer's.
   */
  const sayDeletedElsewhere = (project: Project) => {
    toast(`“${project.name}” was deleted`, {
      lead: <ProjectLead project={project} />,
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          restoreProject.mutate(project);
        },
      },
    });
  };
  const followProjects = useEffectEvent(() => {
    // A project not listed yet (one just made, the list not read again) is
    // left as it is.
    const isListed = (id: string | undefined) =>
      shell.projects.some((entry) => entry.id === id);
    if (!projectsRead) {
      return;
    }
    if (
      projectPage !== undefined &&
      isListed(projectPage) &&
      pageOf?.id !== projectPage
    ) {
      const next = pageOf?.id;
      const deleted = shell.projects.find((entry) => entry.id === projectPage);
      // A delete made in this window says so itself, read here once.
      if (next === undefined && deleted && !deletedHere.delete(deleted.id)) {
        sayDeletedElsewhere(deleted);
      }
      if (draft && next === undefined) {
        unfileDraft({ id: draft.id, projectId: projectPage });
      } else if (draft) {
        updateDraft({
          id: draft.id,
          update: (current) => ({ ...current, projectId: next }),
        });
      }
      getGroupTabRouter(tabId)?.history.replace(
        newChatHref(draft?.id ?? draftId, { project: next }),
      );
    } else if (
      projectPage === undefined &&
      pickedId !== undefined &&
      isListed(pickedId) &&
      picked?.id !== pickedId
    ) {
      if (draft && picked === undefined) {
        pickProject({ projectId: undefined, tabId });
        unfileDraft({ id: draft.id, projectId: pickedId });
      } else {
        fileUnder(picked);
      }
    }
  });
  useEffect(() => {
    followProjects();
  }, [projectsRead, shell.projects, projectPage, pickedId]);

  // The plus opens the web, the computer and Apps beside the new chat, the
  // way a chat's plus opens them beside the chat (`openBesideChat`): on the
  // other side, made where the group has one.
  const openBeside = (href: string) => {
    const opened = ensureGroup();
    if (
      windowTabs.openScreenBeside(href, { chatTab: tabId, gesture: "click" })
    ) {
      onOpenBeside(opened);
      return;
    }
    windowTabs.openScreen(href, {
      after: tabId,
      group: opened,
      from: { reason: "link", tab: tabId },
      select: true,
    });
    onOpenBeside(opened);
  };
  // A box holding one address or one place on the computer and nothing
  // else opens it on Return, in this tab, and what was
  // typed to go there is no draft (`takeBackWords`); anything else in it is a message, which Return sends. The
  // command key with Return searches the web for the words.
  const groupTab = useGroupTab();
  // The words the person typed, and after them the rest of a site's address
  // the box wrote in after the caret (`ahead`), which is in the box and is
  // not theirs.
  const [words, setWords] = useState("");
  // Whether the words fit on one line of the box, as of their last change.
  const [isOneLine, setOneLine] = useState(true);
  const [ahead, setAhead] = useState<{ rest: string; url: string }>();
  // The address of the row the arrows are on, which the box shows in place
  // of the words until the arrows leave the row or it is kept.
  const writtenOver = useRef<string>(undefined);
  // Whether the last key pressed in the box was a letter typed.
  const letterTyped = useRef(false);
  // While someone dictates the box is a message on its way: it finishes no
  // address and lists no rows, and Return stops and sends.
  const [isDictating, setDictating] = useState(false);
  const typedPath = groupTab ? typedPathHere(words) : undefined;
  const { completable, offered } = useFieldPages({
    enabled: groupTab !== null,
  });
  /**
   * The box's words as they change. A letter typed onto the end of one word
   * that starts a site the person goes to has the rest of the site's
   * address written in after the caret, selected, so the next letter
   * replaces it and Backspace takes it away, the way an address field
   * finishes an address.
   */
  const takeWords = (next: string) => {
    const over = writtenOver.current;
    if (over === undefined) {
      if (ahead !== undefined && next === `${words}${ahead.rest}`) {
        return;
      }
    } else if (next === over) {
      return;
    } else {
      writtenOver.current = undefined;
    }
    // Typing onto a row's address goes on from it.
    const before = over ?? words;
    const isTypedOn =
      letterTyped.current &&
      next.length > before.length &&
      next.startsWith(before);
    letterTyped.current = false;
    setWords(next);
    setOneLine(inputRef.current?.isOneLine() ?? true);
    const site =
      isTypedOn &&
      !isDictating &&
      groupTab !== null &&
      typedPathHere(next) === undefined
        ? siteToComplete(next, completable)
        : undefined;
    setAhead(
      site !== undefined && inputRef.current?.completeAhead(site.rest)
        ? site
        : undefined,
    );
  };
  const opens =
    groupTab === null || isDictating
      ? undefined
      : boxOpens({ completedSite: ahead?.url, path: typedPath, words });
  // The list under the box, until Escape puts it away for these words or the
  // box is emptied.
  const [isListPutAway, setListPutAway] = useState(false);
  if (isListPutAway && words === "") {
    setListPutAway(false);
  }
  // Whether the person has typed or changed the words since the box was put
  // here: words that came with a draft or a link are not a choice to make,
  // so they show no list until then. The editor takes a paste, a drop and a
  // cut itself, so those come with no beforeinput and are listened for too.
  const [isEditedHere, setEditedHere] = useState(false);
  const columnRef = useRef<HTMLDivElement>(null);
  const noteEdits = (composer: HTMLDivElement | null) => {
    columnRef.current = composer;
    if (composer === null) {
      return undefined;
    }
    const edited = () => {
      setEditedHere(true);
    };
    const edits = ["beforeinput", "paste", "drop", "cut"];
    for (const edit of edits) {
      composer.addEventListener(edit, edited);
    }
    return () => {
      for (const edit of edits) {
        composer.removeEventListener(edit, edited);
      }
    };
  };
  // A slash or @ menu up in the box has the keys, and the list stays out of
  // the way under it.
  const [isBoxMenuOpen, setBoxMenuOpen] = useState(false);
  const isListHidden =
    isListPutAway || isBoxMenuOpen || isDictating || !isEditedHere;
  const pageRows =
    groupTab === null || isListHidden
      ? []
      : boxPageRows({
          completedSite: ahead?.url,
          pages: offered,
          path: typedPath,
          words,
        });
  // The words the command key with Return searches the web for, while they
  // fit on one line and no menu up in the box has the keys.
  const searchWords =
    groupTab === null || isBoxMenuOpen || isDictating || !isOneLine
      ? undefined
      : boxSearchWords(words);
  // The line that says so, at the list's foot or under the box alone.
  const isSearchShown =
    searchWords !== undefined && !isListPutAway && isEditedHere;
  const [isCommandHeld, setCommandHeld] = useState(false);
  // Lit while the command key is down, so the line shows where Return with
  // it goes before it is pressed.
  useEffect(() => {
    if (!isSearchShown) {
      return;
    }
    const noteKeys = (event: KeyboardEvent) => {
      setCommandHeld(commandKeyHeld(event));
    };
    const letGo = () => {
      setCommandHeld(false);
    };
    window.addEventListener("keydown", noteKeys, true);
    window.addEventListener("keyup", noteKeys, true);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", noteKeys, true);
      window.removeEventListener("keyup", noteKeys, true);
      window.removeEventListener("blur", letGo);
    };
  }, [isSearchShown]);
  const isSearchHeld = isSearchShown && isCommandHeld;
  // The app directory's service the words name, whose site a row opens.
  const directory = useQuery({
    ...rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
    enabled: groupTab !== null,
  }).data;
  const app =
    groupTab === null || isListHidden
      ? undefined
      : boxApp({ apps: directory ?? [], path: typedPath, words });
  // The pages open in this window's other tabs, whose rows end with Switch
  // to tab.
  const showTab = use(WindowContext)?.showTab;
  const openTabOf = useOpenPageTab({
    chatTitles: shell.chatTitles,
    enabled: groupTab !== null && words !== "",
  });
  // Every row under the box, the first being what Return does from it.
  const rows =
    groupTab === null || isListHidden
      ? []
      : boxRows({
          app,
          hasChip: isOneLine && holdsChip(words),
          openTabOf,
          opens,
          pages: pageRows,
          search: isSearchShown,
        });
  const isListed = rows.length > 0;
  // The row the arrows moved to for these words, the first until Down moves
  // past it. The command key held lights the search line instead.
  const [litFor, setLitFor] = useState<{ key: string; words: string }>();
  const litIndex =
    litFor?.words === words
      ? rows.findIndex((row) => boxRowKey(row) === litFor.key)
      : -1;
  const arrowed = Math.max(litIndex, 0);
  // The lit row left the list while the box showed its address: the words
  // come back, as Return now does what the first row does.
  const isLitGone = litFor?.words === words && litIndex === -1;
  useEffect(() => {
    if (isLitGone && writtenOver.current !== undefined) {
      writtenOver.current = undefined;
      inputRef.current?.takeBackOver();
    }
  }, [isLitGone]);
  const lit = isSearchHeld
    ? rows.findIndex((row) => row.kind === "search")
    : arrowed;
  const litRow = rows[lit];
  /**
   * Lights a row, and shows the address of a row that opens a page in the
   * box in place of the words, the way an address field does as the arrows
   * move; the words come back on a row that has none.
   */
  const light = (index: number) => {
    const row = rows[index];
    setLitFor(row === undefined ? undefined : { key: boxRowKey(row), words });
    setSwitchKeyed(undefined);
    const address = rowAddress(row);
    if (address !== undefined) {
      writtenOver.current = address;
      inputRef.current?.writeOver(address);
    } else if (writtenOver.current !== undefined) {
      writtenOver.current = undefined;
      inputRef.current?.takeBackOver();
    }
  };
  /** The row's address shown in the box becomes the words, to go on typing from. */
  const keepWrittenOver = () => {
    const over = writtenOver.current;
    if (over === undefined) {
      return;
    }
    writtenOver.current = undefined;
    inputRef.current?.keepWritten();
    setWords(over);
    setAhead(undefined);
  };
  // The lit row whose Switch to tab button Tab moved the keyboard onto, for
  // these words.
  const [switchKeyed, setSwitchKeyed] = useState<{
    key: string;
    words: string;
  }>();
  const isSwitchKeyed =
    litRow !== undefined &&
    switchKeyed?.key === boxRowKey(litRow) &&
    switchKeyed.words === words &&
    litRow.kind === "page" &&
    litRow.openTab !== undefined;
  /** Goes to the tab a page row's page is open in, or opens it here where that tab is gone. */
  const switchTo = (row: BoxRow) => {
    if (row.kind !== "page") {
      return;
    }
    if (!row.openTab || !showTab?.(row.openTab.id)) {
      openRow(row.row);
    }
  };
  /**
   * The words taken out of the box as they open a place, with the draft they
   * made: an address is not something to send later. A draft holding more
   * than words stays as it is. Back comes to the new chat, empty, under the
   * project it was filed under.
   */
  const takeBackWords = () => {
    const held = draftInNewChatBox(
      store.get(draftsAtom),
      store.get(newChatBoxesAtom),
      tabId,
    );
    const isBoxWordsOnly =
      (inputRef.current?.snapshot().items.length ?? 0) === 0;
    if (!isBoxWordsOnly || (held !== undefined && !isWordsOnly(held))) {
      return;
    }
    inputRef.current?.swapIn({ items: [], prompt: "" });
    dropNewChatWords({
      projectId: projectPage === undefined ? pickedId : undefined,
      tabId,
    });
  };
  // In this tab whatever it opens, a chat included, as sending turns a new
  // tab into its chat in place.
  const openAddress = (address: string) => {
    const target = targetOfAddress(address);
    if (!target) {
      return;
    }
    takeBackWords();
    if (target.kind === "page") {
      // Opened from the box, as from the address field, so it completes.
      noteTypedPage(target.url);
      groupTab?.showPage(target.url);
    } else {
      windowTabs.visitHref(tabId, hrefOfTarget(target));
    }
  };
  const openPath = async (path: TypedPath) => {
    const located = await locateTypedPath(path);
    if (located.kind === "failed") {
      toastMissedPath(located, path.shown);
      return;
    }
    takeBackWords();
    // A path with nothing at it opens a tab at it that says it can't find it.
    windowTabs.visitHref(
      tabId,
      located.kind === "missing"
        ? missingPathHref(located.path, path.written)
        : located.kind === "file"
          ? fileHref(located.path)
          : folderHref(located.path),
    );
  };
  const go = (to: BoxOpens) => {
    if (to.kind === "path") {
      void openPath(to.path);
    } else if (to.kind === "site") {
      openAddress(to.url);
    } else {
      if (to.address.kind === "page" && to.address.httpsByDefault) {
        noteHttpsByDefault(to.address.url);
      }
      openAddress(
        to.address.kind === "page" ? to.address.url : to.address.address,
      );
    }
  };
  const openRow = (row: PageRow) => {
    openAddress(row.page.url);
  };
  const searchWeb = () => {
    if (searchWords !== undefined) {
      takeBackWords();
      const url = webSearchUrl(searchWords);
      noteTypedPage(url);
      groupTab?.showPage(url);
    }
  };
  /** What a row under the box does, as Return does it while the row is lit. */
  const rowDoes = (row: BoxRow): (() => void) => {
    switch (row.kind) {
      case "chat": {
        return () => inputRef.current?.send();
      }
      case "go": {
        return () => {
          go(row.opens);
        };
      }
      case "app": {
        return () => {
          openAddress(`https://${row.app.domain}/`);
        };
      }
      case "page": {
        return () => {
          openRow(row.row);
        };
      }
      case "search": {
        return searchWeb;
      }
    }
  };
  const places = {
    computerName: osConventions().computer,
    onOpenApps: () => {
      openBeside(APPS_HREF);
    },
    onOpenComputer: () => {
      openBeside(filesHref);
    },
    onOpenWeb: () => {
      openBeside(BROWSER_HREF);
    },
  };
  // What the box is stopped or warned by, docked on it.
  const boxNote =
    onlyHere !== undefined
      ? onlyHereNote({
          fileName: onlyHere,
          name:
            computerChoice.nameOf(computerChoice.sendsOn ?? "") ??
            "the other computer",
          onRunHere: () => {
            if (computerChoice.here !== undefined) {
              computerChoice.pick(computerChoice.here);
            }
          },
        })
      : chatNote?.rank === "stop" || chatNote?.showsInNewChat
        ? chatNote
        : undefined;
  const isBoxEmpty =
    words === "" && (draft === undefined || !holdsSomething(draft));
  // Something that has built up, over an empty box with no note of its own.
  // Words put it out of sight and leave its room, so nothing moves as
  // someone starts to type, until they wrap and the box needs the room.
  const offeredNotice = useNewTabNotice({
    enabled: isCentered && projectPage === undefined,
  });
  const notice = boxNote === undefined ? offeredNotice : undefined;
  const [isNoticeUp, setNoticeUp] = useState(false);
  const showsNotice = notice !== undefined && draftsLoaded && isBoxEmpty;
  if (isNoticeUp !== (notice !== undefined && (isNoticeUp || showsNotice))) {
    setNoticeUp(!isNoticeUp);
  }
  const hasNoticeRoom =
    isNoticeUp &&
    (isBoxEmpty || (isOneLine && (draft === undefined || isWordsOnly(draft))));
  /** Writes a notice's request in the empty box, as a draft the person hasn't made theirs. */
  const writeRequest = (prompt: string) => {
    dropNewChatWords({ projectId: pickedId, tabId });
    makeDraft({ isPrefilled: true, tabId, words: prompt });
    inputRef.current?.swapIn({ items: [], prompt });
    inputRef.current?.focusEnd();
  };
  const [isProjectListOpen, setProjectListOpen] = useState(false);
  // `/project` opens the Project button's list, under the box, to type into.
  // A project's page has neither.
  const commands =
    projectPage === undefined
      ? [
          projectCommand(() => {
            setProjectListOpen(true);
          }),
        ]
      : [];
  const projectButton = projectPage === undefined && (
    <NewChatProjectButton
      isOpen={isProjectListOpen}
      onNew={(name) => {
        shell.onNewChatProject({ draftId: draft?.id, tabId }, name);
      }}
      onOpenChange={setProjectListOpen}
      onPick={fileUnder}
      onReturnFocus={() => {
        inputRef.current?.focus();
      }}
      picked={picked}
      projects={shell.projects.filter((entry) => !entry.retired)}
    />
  );

  /** `max-w-2xl` and `max-w-3xl`, as the composer below is held to. */
  const columnMaxPx = isCentered ? 672 : 768;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {pageOf && (
        // A project's page wears a wash of its color from the top, running
        // up behind the bar over the tab (a new tab's, which is clear), and
        // under everything drawn on the page.
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-10 -z-10 h-80 bg-linear-to-b from-(--project-tint-surface)/80 via-(--project-tint-surface)/35 to-transparent project-tint dark:from-(--project-tint-surface)/45 dark:via-(--project-tint-surface)/15"
          style={projectTint(projectColor(pageOf))}
        />
      )}
      {/* Over the composer: filling the group, the mark and its line, with
          the composer at the middle, or a project's page's head, with the
          composer under it and the rest of the page below; in the column,
          the room over a composer at the foot, which a project's page
          fills whole. */}
      <div
        className={cn(
          "flex flex-col items-center px-6",
          pageOf
            ? isCentered
              ? "min-h-0 shrink-0 pt-16 pb-6"
              : "min-h-0 flex-1 overflow-y-auto scroll-fade-y pt-6 pb-4"
            : cn(
                "flex-1 overflow-hidden",
                // The mark and its line keep their height as a long draft
                // grows the box: the room under the box gives first.
                isCentered
                  ? cn(
                      "min-h-fit justify-end",
                      hasNoticeRoom ? "pb-2" : "pb-12 short:pb-8",
                    )
                  : "min-h-0 justify-center",
              ),
        )}
        {...{ [FOLLOWS_SLIDE]: columnMaxPx }}
      >
        {pageOf ? (
          <div className="flex w-full max-w-2xl flex-col gap-8 px-3">
            <ProjectPageHead
              key={pageOf.id}
              onOpenBeside={openBeside}
              project={pageOf}
            />
            {!isCentered && (
              <ProjectPageParts
                onOpenBeside={openBeside}
                project={pageOf}
                tabId={tabId}
              />
            )}
          </div>
        ) : (
          isCentered && (
            <>
              <NewChatIntro />
              {hasNoticeRoom &&
                notice && (
                  // As wide as the box under it.
                  <div
                    className={cn(
                      "-mx-6 mt-12 self-stretch short:mt-8",
                      !isBoxEmpty && "invisible",
                    )}
                  >
                    <div className="mx-auto w-full max-w-2xl px-3">
                      <NewTabNoticeRow notice={notice} onAsk={writeRequest} />
                    </div>
                  </div>
                )}
            </>
          )
        )}
      </div>
      {/* The composer, where files let go on a new tab nobody has written
          in attach to the first message; anywhere else on that tab they
          open in it (`useSidePagesTarget`). */}
      <div
        className={cn(
          "relative isolate z-10 mx-auto w-full shrink-0 px-3",
          isCentered ? "max-w-2xl" : "max-w-3xl pb-3",
        )}
        ref={noteEdits}
        {...{ [FOLLOWS_SLIDE]: columnMaxPx }}
        onKeyDownCapture={(event) => {
          // React carries keys up from a portal too, so a key typed into the
          // Project list's field would reach the box's list here first.
          if (
            !(event.target instanceof Node) ||
            !event.currentTarget.contains(event.target) ||
            isBoxMenuOpen
          ) {
            return;
          }
          // Backspace in a new tab's empty box takes the project it picked
          // off, the way a token comes out of a search field.
          if (
            picked &&
            words === "" &&
            event.key === "Backspace" &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            event.target instanceof HTMLElement &&
            event.target.isContentEditable
          ) {
            event.preventDefault();
            fileUnder(undefined);
            return;
          }
          letterTyped.current =
            event.key.length === 1 &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.nativeEvent.isComposing;
          // The one letter left of what was written in, typed: the box's
          // words stay as they read, so they are taken as typed here.
          if (
            letterTyped.current &&
            ahead !== undefined &&
            writtenOver.current === undefined &&
            event.key === ahead.rest
          ) {
            setWords(`${words}${ahead.rest}`);
            setAhead(undefined);
          }
          if (
            searchWords !== undefined &&
            event.key === "Enter" &&
            commandKeyHeld(event) &&
            !event.shiftKey &&
            !event.altKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.stopPropagation();
            searchWeb();
            return;
          }
          const isPlain =
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing;
          if (isListed && isPlain) {
            // Down and Up move the caret until it stands at the end of the
            // words, where Down goes past the first row.
            if (
              event.key === "ArrowDown" &&
              (arrowed > 0 || inputRef.current?.isCaretAtEnd())
            ) {
              event.preventDefault();
              event.stopPropagation();
              light(Math.min(arrowed + 1, rows.length - 1));
              return;
            }
            if (event.key === "ArrowUp" && arrowed > 0) {
              event.preventDefault();
              event.stopPropagation();
              light(arrowed - 1);
              return;
            }
            // A key that moves the caret keeps the address the box shows
            // for a row, and is back on the first row.
            if (
              event.key === "ArrowLeft" ||
              event.key === "ArrowRight" ||
              event.key === "Home" ||
              event.key === "End"
            ) {
              if (writtenOver.current === undefined) {
                light(0);
              } else {
                keepWrittenOver();
              }
            }
            // Back to the words typed first, then the list goes away.
            if (event.key === "Escape" && arrowed > 0) {
              event.preventDefault();
              event.stopPropagation();
              light(0);
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setListPutAway(true);
              return;
            }
            // Return on the chat row is the box's own, which sends.
            if (event.key === "Enter" && litRow !== undefined) {
              if (litRow.kind !== "chat") {
                event.preventDefault();
                event.stopPropagation();
                if (isSwitchKeyed) {
                  switchTo(litRow);
                } else {
                  rowDoes(litRow)();
                }
              }
              return;
            }
            // Onto the lit row's Switch to tab button, as in Chrome, so
            // Return presses it.
            if (
              event.key === "Tab" &&
              !isSwitchKeyed &&
              litRow?.kind === "page" &&
              litRow.openTab !== undefined
            ) {
              event.preventDefault();
              event.stopPropagation();
              setSwitchKeyed({ key: boxRowKey(litRow), words });
              return;
            }
            // Takes the address the box shows for a row, to go on typing
            // from it.
            if (event.key === "Tab" && writtenOver.current !== undefined) {
              event.preventDefault();
              event.stopPropagation();
              keepWrittenOver();
              return;
            }
          }
          // Shift-Tab back off the Switch to tab button.
          if (
            isSwitchKeyed &&
            event.key === "Tab" &&
            event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey
          ) {
            event.preventDefault();
            event.stopPropagation();
            setSwitchKeyed(undefined);
            return;
          }
          if (
            opens !== undefined &&
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.stopPropagation();
            go(opens);
          }
        }}
      >
        <PromptInput
          attachmentsLead={
            draft ? (
              <>
                <MarkedPills draftId={draft.id} />
                <DraftLinkChips
                  draftId={draft.id}
                  links={draftLinksOf(draft)}
                />
              </>
            ) : undefined
          }
          autoFocus={takesCaret}
          // A share of the window, so a long draft leaves the line over the
          // box in view in a short one.
          autoResizeMaxHeight={
            isCentered ? NEW_TAB_COMPOSER_MAX_HEIGHT : undefined
          }
          commands={commands}
          onMenuOpenChange={setBoxMenuOpen}
          opensAddresses={groupTab !== null}
          // The first project named on a new tab files the chat; one named
          // after the chat has a project, or on a project's page, only goes
          // with the message.
          onNameProject={(named) => {
            if (projectPage === undefined && !picked) {
              fileUnder(shell.projects.find((entry) => entry.id === named.id));
            }
          }}
          draftFor={staging.draftId}
          draftKey={key}
          hasAttachmentsLead={markedCount > 0 || draftLinksOf(draft).length > 0}
          isLoading={shell.waitingTabIds.has(tabId)}
          keyboardHome
          besidePlus={
            <>
              {projectButton}
              <ComputerPicker
                choice={computerChoice}
                onReturnFocus={() => {
                  inputRef.current?.focus();
                }}
              />
            </>
          }
          modelChoice={shell.defaultModelChoice}
          modelElsewhere={
            computerChoice.sendsOn === undefined
              ? undefined
              : modelPickerThere.pickerProps
          }
          modelURI={shell.defaultModelURI}
          note={boxNote}
          // Send does what the lit row does, and with no list what Return
          // does from the box.
          goSearches={litRow?.kind === "search"}
          onGo={
            litRow !== undefined
              ? litRow.kind === "chat"
                ? undefined
                : rowDoes(litRow)
              : opens === undefined
                ? undefined
                : () => {
                    go(opens);
                  }
          }
          onChatDropped={(chat) => {
            const id = staging.draftId();
            if (id !== undefined) {
              updateDraft({
                id,
                update: (current) => withChatAttached(current, chat),
              });
            }
          }}
          onFolders={(paths) => {
            for (const path of paths) {
              openBeside(folderHref(path));
            }
          }}
          onItemRemoved={staging.removeItem}
          onItemsChange={staging.keepItems}
          onShowItem={(item) => {
            if (item.path !== shownPath) {
              openBeside(
                item.kind === "folder"
                  ? folderHref(item.path)
                  : fileHref(item.path),
              );
            }
          }}
          shownPath={shownPath}
          onModelChange={shell.setDefaultModelURI}
          onModelChoiceChange={shell.setDefaultModelChoice}
          onWordsChange={takeWords}
          // Dictated words are written in by the editor, with no beforeinput.
          onDictatingChange={(dictating) => {
            setDictating(dictating);
            if (dictating) {
              setEditedHere(true);
            }
          }}
          // Once, as a new tab or New is asked for over an empty new tab
          // (`glintingNewChatTabsAtom`): never as the tab is shown again or
          // its first words name a draft. Over the box alone, so a note
          // docked above it stays out of the ring.
          overlay={
            isCentered &&
            glints !== undefined && (
              <span
                // A new count is a new ring, which plays from the start.
                key={glints}
                aria-hidden
                className="pointer-events-none absolute -inset-0.5 z-10 field-glint rounded-[20px]"
                data-slot="composer-glint"
                onAnimationEnd={(event) => {
                  if (event.animationName === "field-glint-ring") {
                    endGlint();
                  }
                }}
              />
            )
          }
          onSubmit={(sending) => {
            const send = { ...sending, files: staging.filesOf(sending.files) };
            cancelWords(newChatWordsKey(tabId));
            noteNewTabLeft(send.prompt, columnRef.current);
            const id = draft?.id ?? makeDraft({ tabId, words: send.words });
            sentHere.current = id;
            // The screen stays as it was sent, the words and the project
            // with it, until the tab moves to the chat, which has them in
            // its place from its first frame.
            const sendsOn = computerChoice.sendsOn;
            shell.startChat(
              id,
              sendsOn === undefined
                ? send
                : {
                    ...send,
                    runOn: {
                      ...(computerChoice.modelChoice && {
                        choice: computerChoice.modelChoice,
                      }),
                      device: sendsOn,
                      ...(modelThere && {
                        model: {
                          id: modelThere.id,
                          name: modelThere.name,
                          provider: modelThere.provider,
                        },
                      }),
                    },
                  },
              tabId,
              { ready: staging.whenRemoved(id) },
            );
          }}
          placeholder={
            pageOf ? `New chat in ${pageOf.name}` : `Talk to ${APP_NAME}`
          }
          places={places}
          ref={inputRef}
        />
        {/* Under the box without moving it, so the box stays where it was
            as the list comes and goes; over it for a box at the foot. */}
        {isListed && (
          <NewTabPageList
            className={cn(
              "absolute inset-x-3",
              isCentered ? "top-full mt-2" : "bottom-full mb-2",
            )}
            isCommandHeld={isSearchHeld}
            isSwitchKeyed={isSwitchKeyed}
            lit={lit}
            onRow={(row) => {
              rowDoes(row)();
            }}
            onSwitch={switchTo}
            pages={offered}
            rows={rows}
          />
        )}
        {/* With nothing typed, a quiet line about the apps left to set up,
            where the list comes. */}
        {isCentered && !pageOf && !isListed && !isNoticeUp && words === "" && (
          <SetUpAppsLine
            className="absolute inset-x-3 top-full mt-2"
            onOpen={() => {
              windowTabs.visitHref(tabId, `${APPS_HREF}?show=ready`);
            }}
            tabId={tabId}
          />
        )}
      </div>
      {/* As much room under the composer as over it, so it stands at the
          middle; on a project's page, the rest of the page. */}
      {isCentered &&
        (pageOf ? (
          <div
            className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-6 pt-8"
            {...{ [FOLLOWS_SLIDE]: columnMaxPx }}
          >
            <div className="mx-auto w-full max-w-2xl px-3">
              <ProjectPageParts
                onOpenBeside={openBeside}
                project={pageOf}
                tabId={tabId}
              />
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1" />
        ))}
    </div>
  );
}

/** The address a row opens, which the box shows while the arrows are on it. */
function rowAddress(row: BoxRow | undefined): string | undefined {
  if (row?.kind === "page") {
    return row.row.page.url;
  }
  if (row?.kind === "app") {
    return `https://${row.app.domain}/`;
  }
  return undefined;
}

/** What stands over a new chat's composer: a mark over a line. */
function NewChatHead({
  heading,
  mark,
}: {
  heading: ReactNode;
  mark: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-y-5">
      <div className="grid size-18 place-items-center">{mark}</div>
      <h1 className="font-serif text-2xl leading-none font-normal tracking-[-0.03em] whitespace-nowrap @xl/app-content:text-3xl @3xl/app-content:text-4xl">
        {heading}
      </h1>
    </div>
  );
}

/** The Instrument mark over a line, as a new chat in 1.0 opened under them; the mark draws itself in outline under the pointer. */
function NewChatIntro() {
  return (
    <NewChatHead
      heading={<span className="text-foreground">How can I help?</span>}
      mark={
        <div className="text-brown-300/34 dark:text-brown-900/34">
          <AnimatedOutlineBrandIconGlyph className="size-18" />
        </div>
      }
    />
  );
}

/** Whether words are all a new chat's draft has to send. */
function isWordsOnly(draft: Draft): boolean {
  return (
    !isOnItsWay(draft) &&
    !holdsSomething({ ...draft, words: "" }) &&
    (draft.context ?? []).length === 0
  );
}

/** What was marked in files and moved to the draft, as pills that go with the words. */
function MarkedPills({ draftId }: { draftId: string }) {
  const marked = useComposerAsks({ draftId });
  return marked.length > 0 ? <AskPills asks={marked} /> : null;
}

/** The glints without a tab's, the same map when it had none. */
function withoutTab(ids: ReadonlyMap<string, number>, tab: string) {
  if (!ids.has(tab)) {
    return ids;
  }
  const rest = new Map(ids);
  rest.delete(tab);
  return rest;
}
