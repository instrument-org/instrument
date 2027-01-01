import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { useModelList, worthAskingAgain } from "@/client/hooks/use-model-list";
import { shownName } from "@instrument-org/shared";
import {
  aboutFiles,
  aboutFile,
  FileLead,
  fileLine,
} from "@/client/components/toast-leads";
import { focusAfterPress } from "@/client/lib/keyboard-home";
import { displayLocale } from "@/client/lib/display-locale";
import { NEW_SKILL_ASK } from "@/client/lib/new-skill-ask";
import { skillPickRank } from "@/client/lib/skill-source";
import { lookAtAtom, lookTargetOf } from "@/client/components/window/look-at";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  type ComposerApp,
  type ComposerProject,
} from "@/client/components/app-mention";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import { useProjectsById } from "@/client/components/window/projects-by-id";
import { AttachedFilePreview } from "@/client/components/attached-file-preview";
import {
  AttachedItemPreview,
  ChipPresence,
} from "@/client/components/attached-item-preview";
import {
  type ComposerAction,
  ComposerAddMenu,
  type ComposerMenuView,
  type ComposerPlaces,
} from "@/client/components/composer-add-menu";
import { ComposerActions } from "@/client/components/composer-actions";
import { type useModelPickerThere } from "@/client/components/computer-picker";
import {
  type ComposerFolds,
  ComposerFrame,
} from "@/client/components/composer-frame";
import { FileDropRegion } from "@/client/components/file-drop-region";
import {
  DictationControls,
  landingWords,
} from "@/client/components/dictation-controls";
import { SystemFolderIcon } from "@/client/components/icons/folder-glyph";
import { type ChatNote } from "@/client/components/billing/chat-note";
import { readChoice } from "@/client/lib/model-choice";
import { answerCommands, keyboardPlace } from "@/client/lib/keyboard-place";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { ReplyNote } from "@/client/components/reply-note";
import {
  findsMediaModels,
  MediaModelsPanel,
} from "@/client/components/media-model-picker";
import { ModelNoticeRow } from "@/client/components/model-notice";
import { ModelPicker } from "@/client/components/model-picker";
import { Button } from "@/client/components/ui/button";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { STOP_CHAT } from "@/shared/shortcut-guide";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useModelActions } from "@/client/hooks/use-model-actions";
import {
  canCancelDictation,
  isDictating,
  sendDuringDictation,
  useDictation,
} from "@/client/hooks/use-dictation";
import { type DroppedFolder } from "@/client/hooks/use-file-drop-region";
import { appMentionToken } from "@/client/lib/app-mention";
import {
  type ComposerCommand,
  BUG_COMMAND_ALIASES,
} from "@/client/lib/app-commands";
import { feedbackReport } from "@/client/lib/problem-reports";
import {
  dismissedOffersIn,
  imageNoticeFor,
  noticeFor,
  reachModel,
  readModelStatus,
} from "@/client/lib/model-status";
import { useImageModel } from "@/client/hooks/use-media-model";
import {
  clipboardFilesBeyondEvent,
  shouldAttachClipboardItem,
} from "@/client/lib/paste-clipboard";
import { asFolderPath, displayPath } from "@/client/lib/path-utils";
import { SKILL_LIST_STALE_TIME_MS } from "@/client/lib/skill-query";
import { captureException } from "@/client/lib/capture-exception";
import {
  isBorrowedPath,
  splitTransferItems,
} from "@/client/lib/transfer-items";
import { dataUrlOf } from "@/client/lib/read-file";
import { cn, commandKeyHeld, currentOs } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import {
  foldsIntoToken,
  PASTED_TEXT_MAX_BYTES,
  utf8ByteLength,
} from "@instrument-org/shared/pasted-text";
import { skillMentionToken } from "@instrument-org/shared/skill-mention";
import {
  type FileUpload,
  type StoreId,
  type ChatId,
} from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { BugIcon } from "@phosphor-icons/react/Bug";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { SendStopIcon } from "@/client/components/icons/two-state-icons";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { FolderIcon } from "@phosphor-icons/react/Folder";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue, useSetAtom } from "jotai";
import { AnimatePresence, motion } from "motion/react";
import { BLOCK_CLOSE, BLOCK_OPEN } from "@/client/lib/motion";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "@/client/lib/toast";
import { ulid } from "ulid";

import { featuresAtom } from "../atoms/features";
import {
  appendDictationToPromptAtom,
  draftKeyString,
  landingKeyAtom,
  landsInItsBoxAtom,
  type PromptDraftKey,
  promptDraftRefAtom,
  startMessageIn,
  releasePromptDraftRefAtom,
  removeTransientDraftAtom,
  spokenIntoAtom,
  type SpokenInto,
} from "../atoms/prompt-value";
import { useComposerWords } from "../drafts/use-composer-words";
import { PromptEditor, type PromptEditorRef } from "./prompt-editor";
import { SessionContextRing } from "./session-context-ring";
import { useIsLongWait } from "./ui/delayed";
import { Spinner } from "./ui/spinner";

/**
 * A file the box needs a copy of, since it has no place of its own that
 * lasts: `file` is what the window can read (a pasted picture, a dropped
 * file), and `from` is where one that is only lent lies (`isBorrowedPath`).
 */
export interface FileToCopy {
  id: string;
  mimeType: string;
  name: string;
  size: number;
  source: { file: Blob; from?: string } | { file?: undefined; from: string };
  type: "file";
  url?: string;
}

export type AttachedItem =
  | FileToCopy
  | {
      id: string;
      mimeType: string;
      name: string;
      path: string;
      size: number;
      type: "file";
      url?: string;
    }
  | {
      id: string;
      path: string;
      type: "folder";
    };

const MAX_FILE_PREVIEW_SIZE = 10 * 1024 * 1024;

/** A file known by its path alone, as the box takes it: where it lies, or to be copied where it is only lent. */
function fileAt({
  mimeType,
  name,
  path,
  size,
}: {
  mimeType: string;
  name: string;
  path: string;
  size: number;
}): AttachedItem {
  const file = { id: ulid(), mimeType, name, size, type: "file" as const };
  return isBorrowedPath(path)
    ? { ...file, source: { from: path } }
    : { ...file, path };
}

/**
 * Whether two items are one file given twice. A lent file's place can be
 * written over with another file, so there it also has to be unchanged.
 */
function isSameFile(a: AttachedItem, b: AttachedItem): boolean {
  if ("path" in a || "path" in b) {
    return "path" in a && "path" in b && a.path === b.path;
  }
  const { file: one, from } = a.source;
  const { file: other } = b.source;
  return (
    from !== undefined &&
    from === b.source.from &&
    one instanceof File &&
    other instanceof File &&
    one.lastModified === other.lastModified &&
    one.size === other.size
  );
}

/** What the box holds with a file given to it, unless it has that file. */
function withFile(held: AttachedItem[], file: AttachedItem): AttachedItem[] {
  return held.some((item) => isSameFile(item, file)) ? held : [...held, file];
}

/** Everything a submit clears, so a rejected one can put it back, and everything a surface keeps of a composer it puts away. */
export interface PromptInputDraft {
  items: AttachedItem[];
  prompt: string;
}

export interface PromptInputRef {
  /** Adds words as a quote after what is written, with the caret under it. */
  appendQuote: (words: string) => void;
  clear: () => void;
  /** Writes the rest of what the words start after the caret, selected (`PromptEditorRef.completeAhead`). */
  completeAhead: (rest: string) => boolean;
  focus: () => void;
  /** Focuses the box with the caret after its words. */
  focusEnd: () => void;
  /** Insert at the caret, spaced off from whatever it lands between; a token's wire form becomes its chip. */
  insertText: (text: string) => void;
  /** Whether Down has nowhere left to move the caret (`PromptEditorRef.isCaretAtEnd`). */
  isCaretAtEnd: () => boolean;
  /** Whether the words fit on one line of the box (`PromptEditorRef.isOneLine`). */
  isOneLine: () => boolean;
  /** Keeps what was written in as the person's own words (`PromptEditorRef.keepWritten`). */
  keepWritten: () => void;
  /** Puts back the words written over (`PromptEditorRef.takeBackOver`). */
  takeBackOver: () => void;
  /** Shows words in place of the box's own, outside history (`PromptEditorRef.writeOver`). */
  writeOver: (text: string) => void;
  /**
   * Follows a change made to what the box holds from outside it, such as a
   * file put into a draft's folder or taken out of it: adds each item whose
   * path or id the box does not have yet, and drops each one whose path or id is
   * in `gone`, and each one with a path `keep` says no to.
   */
  mergeItems: (change: {
    added: AttachedItem[];
    gone: string[];
    keep?: (path: string) => boolean;
  }) => void;
  /** Opens the model picker, the way the note's "Change model" does. */
  openModelPicker: () => void;
  /** Opens the file chooser, the way the plus menu's "Add files" does. */
  pickFiles: () => void;
  /** Opens the folder chooser, the way the plus menu's "Work in a local folder" does. */
  pickFolder: () => void;
  restore: (draft: PromptInputDraft) => void;
  /** Sends what the box holds, as Return in it does. */
  send: () => void;
  /**
   * Draws back what a draft holds besides its words, for a box whose words
   * come from somewhere of their own: a chat's, which reads its reply from
   * the draft. Only into a box holding none, so nothing the user has given
   * it since is replaced.
   */
  restoreItems: (items: AttachedItem[]) => void;
  snapshot: () => PromptInputDraft;
  /** Puts the start of a message on the end of the words, once however often it is asked for (`startMessageIn`). */
  startMessage: (start: string) => void;
  /**
   * Puts another draft in the box, words and attachments both, over whatever
   * is in it: for a chat with several replies waiting, where picking one is
   * itself the ask to replace what is there. {@link restore}, which keeps the
   * user's own words, is the other half of that pair.
   */
  swapIn: (draft: PromptInputDraft) => void;
}

interface PromptInputProps {
  /**
   * An element of the host's the button row is drawn into rather than along
   * the box's foot: a head over the words that carries the plus, the model
   * and the arrow. Given, the box keeps only its words and attachments.
   */
  actionsInto?: HTMLElement | null;
  /** Whether the plus is drawn in the button row; off where the host offers its own ways in. A typed slash still offers what the plus would. */
  addMenu?: boolean;
  /** What stands beside the plus along the box's foot: something offered to the message, such as the tabs it goes with. */
  besidePlus?: React.ReactNode;
  /**
   * The model picker's props while the message goes to another computer:
   * that computer's models. The send then waits on nothing about this
   * computer's models.
   */
  modelElsewhere?: ReturnType<typeof useModelPickerThere>["pickerProps"];
  /** Whether the chat has made an image, which is where a newer image model is offered. */
  hasMadeImage?: boolean;
  /** The host's own commands a slash offers, after the box's. */
  commands?: ComposerCommand[];
  /** The slash or @ menu coming up or going away, for a host whose own keys would reach the box ahead of it. */
  onMenuOpenChange?: (open: boolean) => void;
  /** A project picked from the @ menu, once its chip is in the words: a new chat files itself under it. */
  onNameProject?: (project: ComposerProject) => void;
  /** Shows an attached file or folder on disk where the host shows what goes with the message; without it a picture opens large. */
  onShowItem?: (item: { kind: "file" | "folder"; path: string }) => void;
  /** The attached file or folder the host shows now, whose chip is drawn raised. */
  shownPath?: string;
  /** A line of its own over everything else in the box, saying what goes with the message that the person never put there. */
  goingAlong?: React.ReactNode;
  /** What a send with nothing in the box says for the person; without it, an empty box sends nothing. */
  wordsWhenEmpty?: string;
  /** What goes with the words besides files, drawn first in the row attached files land in: places marked in a file, say. */
  attachmentsLead?: React.ReactNode;
  autoFocus?: boolean;
  /** Whether a transient draft's words outlast the box, for a host that lets go of them itself (`removeTransientDraftAtom`). */
  keepsWords?: boolean;
  /** Whether the screen showing the box is worked from it, so the keyboard lands in it as the screen comes up (`keyboard-home.ts`). */
  keyboardHome?: boolean;
  /** Where the box stops growing and the draft starts scrolling, in layout px or a CSS length in them. Null leaves the cap to the host's layout. */
  autoResizeMaxHeight?: null | number | string;
  /** When the box with nothing to send is only its line (`ComposerFrame`'s `folds`). */
  folds?: ComposerFolds;
  className?: string;
  draftKey: PromptDraftKey;
  /** Whether `attachmentsLead` holds anything, which is enough to send with no words. */
  hasAttachmentsLead?: boolean;
  id?: ChatId;
  isLoading: boolean;
  /** A chip at the head of the box, before any attached file: what goes with the prompt besides its words. */
  lead?: React.ReactNode;
  /** What was chosen for the model: how hard it thinks, and Fast. */
  modelChoice?: ModelChoice;
  modelURI?: AIGatewayModelURI.Type;
  /**
   * The chat's note about the account its model runs on, drawn above the box,
   * outside it, while the model has no problem or the note says the next turn
   * can't run; the model's own note docks under it. A model problem, or a
   * note that says it holds sends, holds a send and flashes the note.
   */
  note?: ChatNote;
  /** Something offered above the box, in the notes' place, while there is no note. */
  offer?: React.ReactNode;
  /**
   * Opens what the box holds, while Return opens it and sends nothing: Send
   * then points right, is named Go, and does this.
   */
  onGo?: (() => void) | undefined;
  /** Whether {@link onGo} searches the web: Send then shows a magnifier and is named Search. */
  goSearches?: boolean;
  /** Escape in the words, when no menu of the box's own takes it. */
  onEscape?: () => void;
  /** Up in the box while it has nothing in it, when no menu of its own takes it. */
  onUpFromEmpty?: () => void;
  /** Stops the chat's work, offered in Send's place while the box is empty. */
  onStop?: () => void;
  /** Whether the box is dictating, from the press until the words land, each time that changes. */
  onDictatingChange?: (dictating: boolean) => void;
  /** The draft a file the box takes in is moved into, made if there is none yet; without it, the file stays where it was written. */
  draftFor?: () => string | undefined;
  /** What the box holds besides the words, each time that changes after it first draws. */
  onItemsChange?: (items: AttachedItem[]) => void;
  /**
   * A folder picked or dropped, once it is attached to the box: a draft
   * also opens it in its pane, so the person sees what is in it.
   */
  onFolders?: (paths: string[]) => void;
  /** A chat dropped on the box, to go with the message; the box's own chat (`id`) never is. */
  onChatDropped?: (chat: ChatId) => void;
  /** Laid over the box alone, never over the notes docked above it. */
  overlay?: React.ReactNode;
  /** An item the person took out of the box, by its chip or by putting its words back in the message. */
  onItemRemoved?: (item: AttachedItem) => void;
  /** The model picked, with what is chosen for it. */
  onModelChange: (
    modelURI: AIGatewayModelURI.Type,
    choice: ModelChoice | undefined,
  ) => void;
  /** A choice changed for the model already picked. Without it, the box offers no choices about the model. */
  onModelChoiceChange?: (choice: ModelChoice | undefined) => void;
  onSubmit: (value: {
    /** A file to copy goes as its copy, which `useDraftStaging`'s `filesOf` gives. */
    files?: (FileToCopy | FileUpload.Input)[];
    folders?: { path: string }[];
    /** Sent with the command key: the agent stops the step it is on and reads this next. */
    interrupt?: boolean;
    /** The files and folders as the box shows them, for the message to be drawn with before it is stored. */
    items: readonly AttachedItem[];
    /** Sent with Shift and the command key: it waits for the agent to be done, and goes then. */
    whenDone?: boolean;
    modelChoice: ModelChoice | undefined;
    modelURI: AIGatewayModelURI.Type;
    prompt: string;
    /** The box's own words, which its draft keeps: empty where `prompt` was filled in for files sent with none. */
    words: string;
  }) => void;
  /** Return can open an address or a path the box holds, as a new tab's box does. */
  opensAddresses?: boolean;
  placeholder?: string;
  /** What the host itself puts in the box (`PromptEditor.prefilled`). */
  prefilled?: readonly string[];
  /**
   * A chat's places, for its plus to open beside it (the web, the computer)
   * and the apps to name. Given these, the plus leads with them as tiles.
   */
  places?: Omit<ComposerPlaces, "apps" | "onNameApp">;
  ref?: React.Ref<PromptInputRef>;
  selectedSessionId?: StoreId.Session;
  /**
   * What the command key with Enter does while the box has nothing in it:
   * no words, nothing attached, and nobody dictating.
   */
  onCommandEnterWhenEmpty?: () => void;
  /**
   * While the agent works, the command key with Enter stops the step it is
   * on and sends, so the agent reads the message next, and Shift with them
   * sends the message once the agent is done.
   */
  canSendNow?: boolean;
  /** Whether the box has nothing in it, as it opens and each time that changes. */
  onEmptyChange?: (empty: boolean) => void;
  /** The box's words, as it opens and each time they change. */
  onWordsChange?: (words: string) => void;
  /** Shows where a quote's words are, when its card is pressed. */
  onShowQuote?: (words: string) => void;
  /** Whether files let go anywhere on the box's page attach to it, as the page's one message box; off for a box among a chat's messages. */
  takesPageFiles?: boolean;
}

/** Shift with the command key and Return: sends once the agent is done. */
const SEND_WHEN_DONE_KEYS = "CmdOrCtrl+Shift+Enter";

/**
 * A file or folder in the box's row, growing in and shrinking away. On its way
 * out it takes no press: a second one on its remove button would run the
 * removal again from the render before it left.
 */
export const PromptInput = ({
  actionsInto,
  addMenu = true,
  besidePlus,
  modelElsewhere,
  hasMadeImage = false,
  commands: hostCommands = [],
  onMenuOpenChange,
  onNameProject,
  onShowItem,
  shownPath,
  goingAlong,
  wordsWhenEmpty,
  attachmentsLead,
  autoFocus = false,
  keepsWords = false,
  keyboardHome = false,
  autoResizeMaxHeight,
  folds,
  className,
  draftFor,
  draftKey,
  hasAttachmentsLead = false,
  id,
  isLoading,
  lead,
  modelChoice,
  modelURI,
  note,
  offer,
  goSearches = false,
  onGo,
  onStop,
  onDictatingChange,
  onEscape,
  onUpFromEmpty,
  onFolders,
  onChatDropped,
  onItemsChange,
  onItemRemoved,
  onModelChange,
  onModelChoiceChange,
  onSubmit,
  opensAddresses,
  overlay,
  placeholder,
  prefilled,
  places,
  ref,
  selectedSessionId,
  onCommandEnterWhenEmpty,
  canSendNow,
  onEmptyChange,
  onWordsChange,
  onShowQuote,
  takesPageFiles = true,
}: PromptInputProps) => {
  const features = useAtomValue(featuresAtom);
  const isActiveTab = useIsActiveTab();
  const [attachedItems, setAttachedItems] = useState<AttachedItem[]>([]);
  const [emptied, setEmptied] = useState(0);
  // Told only of changes: the empty box it starts as is not news, and would
  // read as everything taken out before a host's restore lands.
  const onItemsChangeEvent = useEffectEvent((items: AttachedItem[]) => {
    onItemsChange?.(items);
  });
  const reportedItems = useRef(attachedItems);
  useEffect(() => {
    if (reportedItems.current !== attachedItems) {
      reportedItems.current = attachedItems;
      onItemsChangeEvent(attachedItems);
    }
  }, [attachedItems]);
  const [menuView, setMenuView] = useState<ComposerMenuView | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // What the chat's note asked to run on a model picked from its Change model.
  const [afterNotePick, setAfterNotePick] = useState<{
    onPick: (modelURI: AIGatewayModelURI.Type) => void;
  }>();
  // Whether the picker's close follows a pick, which takes the caret back to the words.
  const hasPicked = useRef(false);
  const setLookAt = useSetAtom(lookAtAtom);
  const promptEditorRef = useRef<PromptEditorRef>(null);
  // The box the prompt is written in: what this composer's menus are sized and
  // placed against, so they read as an extension of the prompt rather than as
  // something dropped on top of it. The frame itself rather than everything
  // around it, so the target is the same on every surface whether or not a
  // folder tray is out. Held in state rather than a ref because the menus
  // measure it from their own layout effects, which run before a ref on this
  // element would have been attached.
  const [composerBounds, setComposerBounds] = useState<HTMLDivElement | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const draftKeyed = draftKeyString(draftKey);
  const { setValue, value } = useComposerWords(
    draftKey,
    promptEditorRef,
    reportedItems,
  );
  const onWordsChangeEvent = useEffectEvent((words: string) => {
    onWordsChange?.(words);
  });
  useEffect(() => {
    onWordsChangeEvent(value);
  }, [value]);
  const setInputRef = useSetAtom(promptDraftRefAtom(draftKey));
  const releaseInputRef = useSetAtom(releasePromptDraftRefAtom);
  const appendDictation = useSetAtom(appendDictationToPromptAtom);
  const shownDraft = useRef(draftKeyed);
  useLayoutEffect(() => {
    shownDraft.current = draftKeyed;
  });
  const speakInto = useSetAtom(spokenIntoAtom);
  const landingKey = useSetAtom(landingKeyAtom);
  const landsInItsBox = useSetAtom(landsInItsBoxAtom);
  // What the take under way was spoken into, and whether its words landed in
  // this box: only then does a Send that waited for them go.
  const spokenInto = useRef<SpokenInto>({ key: draftKey, startedAt: 0 });
  const landedHere = useRef(false);
  // The words land in this composer's own editor while it still shows the
  // draft it was recording for, since another tab can show that draft in an
  // editor of its own. Finished even if the composer goes away mid-recording:
  // the words then land in the draft, which keeps them until it comes back.
  const dictation = useDictation({
    finishOnUnmount: true,
    onText: (text) => {
      const key = landingKey(spokenInto.current);
      const editor = promptEditorRef.current;
      landedHere.current =
        editor !== null && shownDraft.current === draftKeyString(key);
      if (editor && landedHere.current) {
        editor.appendDictation(text);
        return;
      }
      appendDictation({ key, text });
    },
    surface: "composer",
  });
  const dictating = isDictating(dictation.phase);
  const isSendingDictation =
    dictation.phase.kind === "transcribing" && dictation.phase.sends === true;
  const onDictatingChangeEvent = useEffectEvent((now: boolean) => {
    onDictatingChange?.(now);
  });
  useEffect(() => {
    onDictatingChangeEvent(dictating);
  }, [dictating]);
  const hasNothing =
    !dictating &&
    value.trim() === "" &&
    attachedItems.length === 0 &&
    !hasAttachmentsLead;
  const onEmptyChangeEvent = useEffectEvent((now: boolean) => {
    onEmptyChange?.(now);
  });
  useEffect(() => {
    onEmptyChangeEvent(hasNothing);
  }, [hasNothing]);
  // A tab put out of sight stays mounted, so its take stops there rather
  // than leave the mic on with no controls showing. Its words still land; a
  // mic still opening has heard nothing yet, so it is let go.
  const stopOutOfSight = useEffectEvent(() => {
    if (dictation.phase.kind === "recording") {
      dictation.stop();
    } else if (dictation.phase.kind === "starting") {
      dictation.cancel();
    }
  });
  useEffect(() => {
    if (!isActiveTab) {
      stopOutOfSight();
    }
  }, [isActiveTab]);

  const {
    data: modelsData,
    isError: modelsIsError,
    isLoading: modelsIsLoading,
    refetch: modelsRefetch,
  } = useModelList();
  // Read one by one: `?? {}` would be an object the compiler counts as
  // changed by the calls it is handed to below, past the hooks between,
  // and it would keep none of what is worked out from the models.
  const modelsErrors = modelsData?.errors;
  const models = modelsData?.models;
  // Choose Model's chord opens this composer's picker as a press on it does.
  const openPickerEvent = useEffectEvent(() => {
    setPickerOpen(true);
    setAfterNotePick(undefined);
    if (worthAskingAgain(modelsData)) {
      void modelsRefetch();
    }
  });
  // Dictate's chord does what a press on the microphone, then on Done, does.
  const dictateEvent = useEffectEvent(() => {
    switch (dictation.phase.kind) {
      case "idle": {
        if (!isLoading) {
          dictation.start();
        }
        break;
      }
      case "recording": {
        dictation.stop();
        break;
      }
      case "starting": {
        dictation.cancel();
        break;
      }
      case "transcribing": {
        break;
      }
    }
  });
  useEffect(() => {
    if (!composerBounds) {
      return;
    }
    return answerCommands({
      answers: {
        ...(!dictating && {
          chooseModel: () => {
            openPickerEvent();
          },
        }),
        dictate: () => {
          dictateEvent();
        },
      },
      element: () => composerBounds,
    });
  }, [composerBounds, dictating]);
  // Escape throws a take away while there is something to cancel, when the keyboard
  // is in this box, or anywhere else in its side of the tab group but a
  // field. Taken on the way down, ahead of the chat's
  // Escape, which would stop the chat instead.
  const cancelable = canCancelDictation(dictation.phase);
  // A failed take read again lands where it was spoken, whatever the box shows by then.
  const isSpeaking =
    dictation.phase.kind === "starting" || dictation.phase.kind === "recording";
  const noteTake = useEffectEvent(() => {
    spokenInto.current = speakInto(draftKey);
  });
  useEffect(() => {
    if (isSpeaking) {
      noteTake();
    }
  }, [isSpeaking]);
  const cancelOnEscape = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (
      event.key !== "Escape" ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(target instanceof Node) ||
      !composerBounds
    ) {
      return;
    }
    const place = keyboardPlace();
    const side = composerBounds.closest("[data-group-side]");
    const inThisBox = composerBounds.contains(target);
    const inThisSide =
      place !== null && (side ?? composerBounds).contains(place);
    if (!inThisBox && !(inThisSide && !isTypingTarget(target))) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dictation.cancel();
  });
  useEffect(() => {
    if (!cancelable || !isActiveTab) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      cancelOnEscape(event);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [cancelable, isActiveTab]);
  const { data: skills = [] } = useQuery(
    rpcClient.workspace.skill.list.queryOptions({
      // A chat's own folders have skills of their own.
      input: id === undefined ? undefined : { chatId: id },
      staleTime: SKILL_LIST_STALE_TIME_MS,
    }),
  );
  // The person's own first, which a bare slash also lists in this order.
  const userInvocableSkills = skills
    .filter((skill) => skill.userInvocable)
    .toSorted(
      (a, b) =>
        skillPickRank(a.source) - skillPickRank(b.source) ||
        a.name.localeCompare(b.name),
    );
  // The apps the workspace has, for a slash to name: any standing, since a
  // message can be about an app before it is connected.
  const { data: appList } = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const appsBySlug = useAppsBySlug();
  // Named with the account where the service has several, so two Gmails read apart.
  const composerApps: ComposerApp[] = (appList?.apps ?? []).map((app) => ({
    face: appsBySlug.get(app.slug)?.face,
    icon: app.icon,
    name: appsBySlug.get(app.slug)?.title ?? app.name,
    site: app.site,
    slug: app.slug,
  }));
  // The projects in use, for an @ to name.
  const composerProjects: ComposerProject[] = [...useProjectsById().values()];

  const { data: disabledProviders } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  const { data: signedOutAccounts } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  // The hooks the model's state is worked out from go ahead of it, so the
  // compiler keeps what it works out rather than making it on each render.
  const { dismiss, dismissals } = useDismissals();
  // Read on every render rather than at pick time: a selection made before a
  // policy change, a withdrawn model or a newer release can change underneath
  // the user without anything here being touched.
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  // Counts the sends the notice refused, for the row to flash at each one.
  const [noticeNudge, setNoticeNudge] = useState(0);
  const disabled = new Set(disabledProviders);
  const accounts = useSignInAccounts();
  const signedOut = new Set(signedOutAccounts?.map((account) => account.id));
  // The chosen model as this computer reaches it. The send still names the
  // URI as stored, and the main process routes it the same way.
  const reached = reachModel(
    { ...modelsData, unavailable: new Set([...disabled, ...signedOut]) },
    modelURI,
  );
  const selectedModel = reached.model;
  const readModelChoice = readChoice(selectedModel, modelChoice);
  // A model's choices go with it: another starts on its defaults, unless it
  // was picked with a choice of its own, and the same one keeps what it has.
  const changeModel = (
    uri: AIGatewayModelURI.Type,
    picked?: { choice: ModelChoice | undefined },
  ) => {
    const kept = uri === reached.uri ? modelChoice : undefined;
    onModelChange(uri, picked ? picked.choice : kept);
  };
  const modelStatus = readModelStatus({
    accounts,
    connections: modelsData?.connections,
    disabled,
    dismissedOffers: dismissedOffersIn(dismissals),
    errors: modelsErrors,
    isError: modelsIsError,
    isLoading: modelsIsLoading,
    models,
    modelURI,
    providerNames: new Map(
      [...providerMetadataMap].map(([type, metadata]) => [type, metadata.name]),
    ),
    routes: modelsData?.routes,
    signedOut,
  });
  const notice = noticeFor(modelStatus);
  const isElsewhere = modelElsewhere !== undefined;
  // The image model every chat makes images with, read while the picker can
  // show it or a chat that made an image can offer its newer release.
  const imageModel = useImageModel({ enabled: pickerOpen || hasMadeImage });
  const modelActions = useModelActions({
    onChoose: () => {
      setPickerOpen(true);
    },
    onRetry: () => {
      void modelsRefetch();
    },
    onSwitch: ({ model }) => {
      changeModel(model.uri);
    },
    onSwitchImage: ({ uri }) => {
      imageModel.picker.onValueChange(uri);
    },
  });
  // This computer's model says nothing while the message goes to another.
  const modelNotice =
    isElsewhere || !notice ? undefined : modelActions.withCancel(notice);
  const dismissOffer =
    modelStatus.kind === "newer"
      ? () => {
          dismiss(dismissalKey.modelOffer(modelStatus.offerKey));
        }
      : undefined;
  const noticeRow = modelNotice && (
    <ModelNoticeRow
      notice={modelNotice}
      nudge={noticeNudge}
      onAction={modelActions.act}
      onDismiss={dismissOffer}
    />
  );
  // Only while the chat's model has nothing to say: that note is about the next turn.
  const imageNoticeRow = !isElsewhere &&
    !modelNotice &&
    hasMadeImage &&
    imageModel.offer && (
      <ModelNoticeRow
        notice={imageNoticeFor(imageModel.offer)}
        onAction={modelActions.act}
        onDismiss={imageModel.dismissOffer}
      />
    );
  const choiceNote = !modelNotice &&
    onModelChoiceChange &&
    readModelChoice.notice && (
      <ReplyNote
        icon={InfoIcon}
        onDismiss={() => {
          onModelChoiceChange(readModelChoice.kept);
        }}
        tone="neutral"
      >
        {readModelChoice.notice}
      </ReplyNote>
    );
  // The chat's note over the box, unless the model has a problem to fix
  // first: the model's note says that, and only one that Instrument's account
  // stops the next turn shows beside it. A subscription's usage limit waits
  // for its account to be on and signed in.
  const isModelProblem = modelNotice?.tone === "problem";
  const chatNote =
    note &&
    (!isModelProblem || (note.rank === "stop" && note.isAboutInstrument))
      ? note.render({
          nudge: noticeNudge,
          openModelPicker: (then) => {
            setAfterNotePick(then && { onPick: then });
            setPickerOpen(true);
          },
          pickModel: (uri, how) => {
            changeModel(
              uri,
              how?.keepsChoice ? { choice: modelChoice } : undefined,
            );
          },
        })
      : undefined;
  const hasNote = Boolean(
    chatNote || noticeRow || imageNoticeRow || choiceNote,
  );
  // Having no provider yet is a quiet note, yet a send has nothing to run on
  // until one is added, so it is held like a problem's.
  const holdsSend =
    note?.holdsSend === true ||
    (!isElsewhere && (isModelProblem || modelStatus.kind === "no-models"));

  useEffect(() => {
    const editor = promptEditorRef.current;
    setInputRef(editor);
    return () => {
      releaseInputRef({ editor, keyed: draftKeyed });
    };
  }, [setInputRef, releaseInputRef, draftKeyed]);

  // A transient draft belongs to the surface that mounted it, so drop it when
  // that surface goes away or re-keys. Without this it would outlive the page
  // and follow the user to the next skill.
  const transientDraftId =
    draftKey.scope === "transient" && !keepsWords ? draftKey.id : undefined;
  const removeTransientDraft = useSetAtom(removeTransientDraftAtom);
  useEffect(() => {
    if (transientDraftId === undefined) {
      return;
    }
    return () => {
      removeTransientDraft(transientDraftId);
    };
  }, [removeTransientDraft, transientDraftId]);

  useLayoutEffect(() => {
    if (!autoFocus || !isActiveTab) {
      return;
    }
    return focusAfterPress(() => {
      promptEditorRef.current?.focus();
      promptEditorRef.current?.moveCaretToEnd();
    });
  }, [autoFocus, isActiveTab]);

  const processFiles = (files: File[] | FileList) => {
    for (const file of files) {
      const path = window.api.getFilePath(file);
      const attached = {
        id: ulid(),
        mimeType: file.type,
        name: file.name,
        size: file.size,
        type: "file" as const,
      };
      const item: AttachedItem =
        path.trim() === ""
          ? { ...attached, source: { file } }
          : isBorrowedPath(path)
            ? { ...attached, source: { file, from: path } }
            : { ...attached, path };
      const add = (added: AttachedItem) => {
        setAttachedItems((prev) => withFile(prev, added));
      };
      if (
        file.size > MAX_FILE_PREVIEW_SIZE ||
        !file.type.startsWith("image/")
      ) {
        add(item);
        continue;
      }
      dataUrlOf(file).then(
        (url) => {
          add({ ...item, url });
        },
        (error: unknown) => {
          if ("source" in item) {
            // Whether it can be read is its copy's to say.
            add(item);
            return;
          }
          toast.error("Couldn’t attach the file", {
            cause: error,
            line: fileLine({ path: file.name }),
          });
        },
      );
    }
  };

  const attachFolders = (folders: DroppedFolder[]) => {
    // Split the drop against the rendered list so the toast happens here,
    // once, rather than inside the updater -- React may call an updater more
    // than once and would repeat the notification.
    const existingPaths = new Set(
      attachedItems.filter((i) => i.type === "folder").map((i) => i.path),
    );
    const duplicates: string[] = [];
    const newFolders: Extract<AttachedItem, { type: "folder" }>[] = [];

    for (const folder of folders) {
      if (existingPaths.has(folder.path)) {
        duplicates.push(folder.path);
      } else {
        newFolders.push({
          id: ulid(),
          path: folder.path,
          type: "folder",
        });
      }
    }

    if (duplicates.length > 0) {
      toast.info(
        duplicates.length === 1
          ? "That folder is already added"
          : `${duplicates.length.toLocaleString(displayLocale)} folders are already added`,
        aboutFiles(duplicates.map((path) => ({ isFolder: true, path }))),
      );
    }

    if (newFolders.length === 0) {
      return;
    }

    // `attachedItems` is a render-old snapshot, so re-check inside the
    // updater: back-to-back drops of the same folder both read the same
    // snapshot and would otherwise each append it.
    setAttachedItems((prev) => {
      const paths = new Set(
        prev.filter((i) => i.type === "folder").map((i) => i.path),
      );
      const unseen = newFolders.filter((f) => !paths.has(f.path));
      return unseen.length > 0 ? [...prev, ...unseen] : prev;
    });
    onFolders?.(newFolders.map((folder) => folder.path));
  };

  const removeAttachedItem = (attachedItemId: string) => {
    const removed = attachedItems.find((item) => item.id === attachedItemId);
    setAttachedItems((prev) =>
      prev.filter((item) => item.id !== attachedItemId),
    );
    if (removed) {
      onItemRemoved?.(removed);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) {
      return;
    }

    processFiles(files);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // What the Photos picker hands over is kept by its path, as files added
  // from the open panel are: moved into the draft's own folder where the box
  // writes into one, so it outlasts a relaunch and goes with the message. A
  // box with no draft is given it in a temporary folder, to copy it from.
  const handlePhotosPick = async () => {
    const draftId = draftFor?.();
    const [error, photos] = await safe(
      rpcClient.mac.choosePhotos.call({
        title: "Choose Photos",
        ...(draftId === undefined ? {} : { draftId }),
      }),
    );
    if (error || photos === null) {
      toast.error("Couldn’t open Photos", { cause: error ?? undefined });
      return;
    }
    const added = photos.map(
      ({ filename, mimeType, path, size }): AttachedItem => {
        const photo = { mimeType, name: filename, path, size };
        return draftId === undefined
          ? fileAt(photo)
          : { ...photo, id: ulid(), type: "file" };
      },
    );
    setAttachedItems((prev) => {
      const held = new Set(
        prev.flatMap((item) => ("path" in item ? [item.path] : [])),
      );
      return [
        ...prev,
        ...added.filter((item) => !("path" in item && held.has(item.path))),
      ];
    });
  };

  // A file's tab let go on the box: the file where it lies, by its path, as
  // one chosen in the open panel goes.
  const attachFileAt = async (filePath: string) => {
    const [error, file] = await safe(
      rpcClient.utils.fileToAttach.call({ path: filePath }),
    );
    if (error || !file) {
      toast.error("Couldn’t attach the file", {
        cause: error ?? undefined,
        line: fileLine({ path: filePath }),
      });
      return;
    }
    setAttachedItems((prev) =>
      prev.some((item) => "path" in item && item.path === file.path)
        ? prev
        : [
            ...prev,
            fileAt({
              mimeType: file.mimeType,
              name: file.filename,
              path: file.path,
              size: file.size,
            }),
          ],
    );
  };

  const handleFolderPick = async () => {
    const [error, result] = await safe(
      rpcClient.utils.showFolderPicker.call({}),
    );
    if (error) {
      toast.error("Couldn’t open the folder picker", { cause: error });
      return;
    }
    if (!result) {
      return;
    }
    const folderPath = result.path;

    // Notify outside the updater: React may run an updater more than once, and
    // a duplicate pick would then toast twice.
    if (
      attachedItems.some((i) => i.type === "folder" && i.path === folderPath)
    ) {
      toast.info(
        "That folder is already added",
        aboutFile({ isFolder: true, path: folderPath }),
      );
      return;
    }

    setAttachedItems((prev) =>
      prev.some((i) => i.type === "folder" && i.path === folderPath)
        ? prev
        : [
            ...prev,
            {
              id: ulid(),
              path: folderPath,
              type: "folder",
            },
          ],
    );
    onFolders?.([folderPath]);
  };

  const attachedFiles = attachedItems.filter((i) => i.type === "file");
  const attachedFolders = attachedItems.filter((i) => i.type === "folder");

  const actions: ComposerAction[] = [
    {
      icon: PaperclipIcon,
      id: "add-files",
      label: places ? "Attach files" : "Add files",
      onSelect: () => {
        fileInputRef.current?.click();
      },
    },
    // Apple's Photos picker, which only a Mac has.
    ...(currentOs() === "mac"
      ? [
          {
            icon: ImageIcon,
            id: "add-photos",
            label: places ? "Attach photos" : "Add photos",
            onSelect: () => {
              void handlePhotosPick();
            },
          },
        ]
      : []),
    {
      icon: FolderIcon,
      id: "work-in-folder",
      label: places ? "Add a folder" : "Work in a local folder",
      onSelect: () => {
        void handleFolderPick();
      },
    },
  ];

  // What a slash starting the box answers with besides: feedback or a bug
  // report about the chat, or with no chat, about the app.
  const commands: ComposerCommand[] = [
    {
      aliases: ["feedback"],
      description: id ? "Send feedback about this chat" : "Send feedback",
      icon: ChatTeardropTextIcon,
      id: "feedback",
      onSelect: () => {
        openReportDialog(
          feedbackReport({
            chatId: id,
            surface: "slash-command",
            tag: undefined,
          }),
        );
      },
    },
    {
      aliases: BUG_COMMAND_ALIASES,
      description: id ? "Report a bug in this chat" : "Report a bug",
      icon: BugIcon,
      id: "bug",
      onSelect: () => {
        openReportDialog(
          feedbackReport({ chatId: id, surface: "slash-command", tag: "bug" }),
        );
      },
    },
    ...hostCommands,
  ];

  const composerPlaces: ComposerPlaces | undefined = places && {
    ...places,
    apps: composerApps,
    onNameApp: (app) => {
      promptEditorRef.current?.insertText(appMentionToken(app));
    },
  };

  const goLabel = goSearches ? "Search" : onGo ? "Go" : "Send";
  // Shift and the command key held while the agent works and the box has
  // something: Return would wait for the agent rather than send, so Send
  // wears a clock before it is pressed.
  const sendsWhenDone = Boolean(canSendNow) && !onGo && !hasNothing;
  const [isWhenDoneHeld, setWhenDoneHeld] = useState(false);
  if (!sendsWhenDone && isWhenDoneHeld) {
    setWhenDoneHeld(false);
  }
  useEffect(() => {
    if (!sendsWhenDone) {
      return;
    }
    const noteKeys = (event: KeyboardEvent) => {
      setWhenDoneHeld(event.shiftKey && commandKeyHeld(event));
    };
    const letGo = () => {
      setWhenDoneHeld(false);
    };
    window.addEventListener("keydown", noteKeys, true);
    window.addEventListener("keyup", noteKeys, true);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", noteKeys, true);
      window.removeEventListener("keyup", noteKeys, true);
      window.removeEventListener("blur", letGo);
    };
  }, [sendsWhenDone]);
  const showsWhenDone = sendsWhenDone && isWhenDoneHeld && isActiveTab;
  const hasSomethingToSend = Boolean(
    value.trim() ||
    attachedItems.length > 0 ||
    hasAttachmentsLead ||
    wordsWhenEmpty,
  );
  const canSubmit =
    !isLoading &&
    hasSomethingToSend &&
    modelURI &&
    (selectedModel || isElsewhere);
  // What the round button does while there is a turn to stop and nothing to
  // send; without it, the button is Send.
  const stop = !dictating && !canSubmit && !isLoading ? onStop : undefined;
  // A send is usually stored in a few frames, so the button and the controls
  // beside it look as they did until one takes longer. Send itself does
  // nothing meanwhile.
  const isSlowSend = useIsLongWait(isLoading);

  const maxHeight =
    autoResizeMaxHeight === undefined ? 400 : autoResizeMaxHeight;

  const validateSubmission = () => {
    if (modelStatus.kind === "loading" && !isElsewhere) {
      toast.info("Models are still loading", {
        description: "Try sending again in a moment.",
        id: "models-loading",
      });
      return false;
    }
    // The note already says what is wrong and holds the fix, so a send it
    // refuses draws the eye there rather than saying it again.
    if (holdsSend) {
      setNoticeNudge((n) => n + 1);
      return false;
    }
    return Boolean(canSubmit);
  };

  /** How a send goes while the agent works; left out, as Return sends. */
  type SendHow = "interrupt" | "whenDone" | undefined;

  const handleSubmit = (how: SendHow) => {
    if (!validateSubmission() || !modelURI) {
      return;
    }

    const trimmedPrompt = value.trim();
    const hasAttachments =
      attachedFiles.length > 0 || attachedFolders.length > 0;
    const isFilesAlone = !trimmedPrompt && hasAttachments;
    const prompt = isFilesAlone
      ? reviewAttachedWords(attachedFiles.length, attachedFolders.length)
      : hasNothing && wordsWhenEmpty
        ? wordsWhenEmpty
        : trimmedPrompt;

    onSubmit({
      files:
        attachedFiles.length > 0
          ? attachedFiles.map((f) =>
              "path" in f
                ? {
                    filename: f.name,
                    mimeType: f.mimeType,
                    path: f.path,
                    size: f.size,
                  }
                : f,
            )
          : undefined,
      folders:
        attachedFolders.length > 0
          ? attachedFolders.map((folder) => ({ path: folder.path }))
          : undefined,
      ...(how === "interrupt" && { interrupt: true }),
      items: attachedItems,
      ...(how === "whenDone" && { whenDone: true }),
      modelChoice: readModelChoice.kept,
      modelURI,
      prompt,
      words: isFilesAlone ? "" : prompt,
    });
    // What the model cannot do has been said, and goes with the send.
    if (readModelChoice.notice) {
      onModelChoiceChange?.(readModelChoice.kept);
    }
  };

  // Enter pressed while recording waits for the words, then sends them with
  // whatever else is in the box, where they landed in it. It goes on the render that has them, since
  // the send reads the draft as rendered.
  const sendWhenLanded = useRef<{ how: SendHow }>(undefined);
  const submitLanded = useEffectEvent((how: SendHow) => {
    handleSubmit(how);
  });
  useEffect(() => {
    const landed = sendWhenLanded.current;
    if (landed) {
      sendWhenLanded.current = undefined;
      submitLanded(landed.how);
    }
  }, [value]);
  // The Send button and Enter alike. While recording, or while the words are
  // on their way, they are appended first; while the mic opens, nothing goes,
  // so a send never leaves them behind.
  const send = (how?: SendHow) => {
    switch (sendDuringDictation(dictation.phase)) {
      case "send": {
        handleSubmit(how);
        break;
      }
      case "land-then-send": {
        // The box has moved on from what the take was spoken into, so its
        // words go there and the send is of what the box has.
        if (
          draftKeyString(spokenInto.current.key) !== draftKeyed ||
          !landsInItsBox(spokenInto.current)
        ) {
          dictation.stop();
          handleSubmit(how);
          break;
        }
        dictation.stop({
          onLanded: () => {
            if (landedHere.current) {
              sendWhenLanded.current = { how };
            }
          },
        });
        break;
      }
      case "wait": {
        break;
      }
    }
  };

  useImperativeHandle(ref, () => ({
    appendQuote: (words) => {
      promptEditorRef.current?.appendQuote(words);
    },
    clear: () => {
      promptEditorRef.current?.clear();
      setAttachedItems([]);
      setEmptied((count) => count + 1);
    },
    completeAhead: (rest) =>
      promptEditorRef.current?.completeAhead(rest) ?? false,
    focus: () => {
      promptEditorRef.current?.focus();
    },
    focusEnd: () => {
      promptEditorRef.current?.focus();
      promptEditorRef.current?.moveCaretToEnd();
    },
    insertText: (text) => {
      promptEditorRef.current?.insertText(text);
    },
    startMessage: (start) => {
      if (promptEditorRef.current) {
        promptEditorRef.current.moveCaretToEnd();
        startMessageIn(promptEditorRef.current, start);
      }
    },
    isCaretAtEnd: () => promptEditorRef.current?.isCaretAtEnd() ?? false,
    isOneLine: () => promptEditorRef.current?.isOneLine() ?? true,
    keepWritten: () => {
      promptEditorRef.current?.keepWritten();
    },
    takeBackOver: () => {
      promptEditorRef.current?.takeBackOver();
    },
    writeOver: (text) => {
      promptEditorRef.current?.writeOver(text);
    },
    mergeItems: ({ added, gone, keep }) => {
      const leaving = new Set(gone);
      setAttachedItems((prev) => {
        const kept = prev.filter(
          (item) =>
            !leaving.has(item.id) &&
            !(
              "path" in item &&
              (leaving.has(item.path) || keep?.(item.path) === false)
            ),
        );
        const held = new Set(
          kept.flatMap((item) =>
            "path" in item ? [item.id, item.path] : [item.id],
          ),
        );
        const arriving = added.filter(
          (item) =>
            !held.has(item.id) && !("path" in item && held.has(item.path)),
        );
        return kept.length === prev.length && arriving.length === 0
          ? prev
          : [...kept, ...arriving];
      });
    },
    openModelPicker: () => {
      setPickerOpen(true);
    },
    pickFiles: () => {
      fileInputRef.current?.click();
    },
    pickFolder: () => {
      void handleFolderPick();
    },
    // Only into a composer the user left alone: a send can fail after they have
    // started the next prompt, and their new words outrank the rejected ones.
    restore: (draft) => {
      if (
        promptEditorRef.current?.getValue().trim() ||
        attachedItems.length > 0
      ) {
        return;
      }
      promptEditorRef.current?.setValue(draft.prompt);
      setAttachedItems(draft.items);
    },
    restoreItems: (items) => {
      if (attachedItems.length > 0) {
        return;
      }
      setAttachedItems(items);
    },
    send: () => {
      send();
    },
    snapshot: () => ({
      items: attachedItems,
      prompt: promptEditorRef.current?.getValue() ?? "",
    }),
    swapIn: (draft) => {
      promptEditorRef.current?.setValue(draft.prompt);
      setAttachedItems(draft.items);
    },
  }));

  const attachRestOfClipboard = (eventPaths: string[]) => {
    void rpcClient.files.clipboardFiles
      .call()
      .catch(() => ({ files: [] }))
      .then(({ files }) => {
        const rest = clipboardFilesBeyondEvent(files, eventPaths);
        const restFolders = rest.filter((file) => file.isFolder);
        if (restFolders.length > 0) {
          attachFolders(
            restFolders.map(({ path }) => ({ path, type: "folder" })),
          );
        }
        const restFiles = rest.filter((file) => !file.isFolder);
        if (restFiles.length === 0) {
          return;
        }
        setAttachedItems((prev) =>
          restFiles
            .map(({ mimeType, path, size }) =>
              fileAt({ mimeType, name: shownName(path), path, size }),
            )
            .reduce(withFile, prev),
        );
      });
  };

  const handlePaste = (e: ClipboardEvent) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) {
      return false;
    }
    const text = clipboardData.getData("text/plain");
    const hasText = text.trim().length > 0;

    // A folder copied in Finder or Explorer pastes as an item of kind `file`,
    // so it goes to the same folder handler a dropped one does.
    const { files, folders, unresolvedFolders } = splitTransferItems({
      getFilePath: window.api.getFilePath,
      items: clipboardData.items,
      shouldAttachFile: (item) => {
        const file = item.getAsFile();
        return shouldAttachClipboardItem({
          hasText,
          isOnDisk: file !== null && window.api.getFilePath(file).length > 0,
          item,
        });
      },
    });

    if (unresolvedFolders > 0 && folders.length === 0) {
      captureException(
        new Error("Could not get folder paths from pasted items"),
      );
    }

    if (files.length > 0 || folders.length > 0) {
      e.preventDefault();
      if (folders.length > 0) {
        attachFolders(folders);
      }
      processFiles(files);
      // Files with paths are a Finder-style copy, whose paste event carries
      // only the first of them; the others are on the computer's own list.
      const eventPaths = [
        ...files.map((file) => window.api.getFilePath(file)),
        ...folders.map((folder) => folder.path),
      ].filter((path) => path.length > 0);
      if (eventPaths.length > 0) {
        attachRestOfClipboard(eventPaths);
      }
      return true;
    }

    // A paste the message can't carry as words goes as a file the agent
    // reads; anything shorter the editor folds into a token itself.
    const pastedSoFar = promptEditorRef.current?.pastedBytes() ?? 0;
    if (
      foldsIntoToken(text) &&
      pastedSoFar + utf8ByteLength(text) > PASTED_TEXT_MAX_BYTES
    ) {
      e.preventDefault();

      const blob = new Blob([text], { type: "text/plain" });
      const lineCount = text.split("\n").length;
      const filename = `pasted-text-${lineCount}-lines.txt`;

      setAttachedItems((prev) => [
        ...prev,
        {
          id: ulid(),
          mimeType: "text/plain",
          name: filename,
          size: blob.size,
          source: { file: blob },
          type: "file",
        },
      ]);

      toast.info("Attached your text as a file", {
        lead: <FileLead path={filename} />,
        line: `${text.length.toLocaleString(displayLocale)} characters`,
      });
      return true;
    }
    return false;
  };

  return (
    <div
      className={cn("relative flex flex-col", className)}
      data-keyboard-home={keyboardHome ? "1" : undefined}
    >
      {/* Notes dock over the box, never inside it: the chat's note, then the
          model's, nearest the words it holds back. They fade at their full
          height, as the box's attachments row does (`composer-frame.tsx`). */}
      <AnimatePresence initial={false}>
        {hasNote && (
          <motion.div
            animate={{ opacity: 1 }}
            className="shrink-0 overflow-hidden"
            exit={{ opacity: 0, transition: BLOCK_CLOSE }}
            initial={{ opacity: 0 }}
            key="notes"
            transition={BLOCK_OPEN}
          >
            <div
              className="flex flex-col gap-2 pb-2"
              data-slot="reply-note-slot"
            >
              {chatNote}
              {noticeRow}
              {imageNoticeRow}
              {choiceNote}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {!hasNote && offer}
      <FileDropRegion
        enabled={isActiveTab}
        note="Drop to attach to your message"
        onChatDropped={onChatDropped}
        onFilePathDropped={(filePath) => void attachFileAt(filePath)}
        onFilesDropped={processFiles}
        onFoldersDropped={attachFolders}
        onLinkDropped={(url) => promptEditorRef.current?.insertText(url)}
        ownChat={id}
        takesPageFiles={takesPageFiles}
      >
        <ComposerFrame
          actions={
            <ComposerActions
              end={
                <>
                  {!dictating &&
                    features.context_ring &&
                    id &&
                    selectedSessionId && (
                      <SessionContextRing
                        id={id}
                        model={selectedModel}
                        selectedSessionId={selectedSessionId}
                      />
                    )}

                  {!dictating && modelElsewhere && (
                    <ModelPicker
                      {...modelElsewhere}
                      align="end"
                      className="min-w-0 shrink"
                      disabled={isSlowSend}
                      hasShortcut
                      onClose={() => {
                        setPickerOpen(false);
                        promptEditorRef.current?.focus();
                      }}
                      onOpenChange={setPickerOpen}
                      open={pickerOpen}
                    />
                  )}
                  {!dictating && !isElsewhere && (
                    <ModelPicker
                      align="end"
                      choice={modelChoice}
                      className="min-w-0 shrink"
                      connections={modelsData?.connections}
                      disabled={isSlowSend}
                      errors={modelsErrors}
                      hasShortcut
                      images={{
                        finds: (query) =>
                          findsMediaModels(imageModel.picker.models, query),
                        panel: ({ lead: tabs, onClose, query }) => (
                          <MediaModelsPanel
                            {...imageModel.picker}
                            initialQuery={query}
                            lead={tabs}
                            onClose={onClose}
                            onPick={imageModel.picker.onValueChange}
                          />
                        ),
                      }}
                      isError={modelsIsError}
                      isLoading={modelsIsLoading}
                      models={models}
                      modelURI={reached.uri}
                      notice={modelNotice}
                      onAccountChange={(uri, picked) => {
                        // Only a model picked runs what a note stopped.
                        hasPicked.current = true;
                        changeModel(uri, picked);
                      }}
                      onAction={modelActions.act}
                      onAddProvider={() => {
                        // Opened from a note, the picker is choosing what this
                        // chat goes on with, so the sheet's pick answers that.
                        openLogin(
                          { forStoppedChat: afterNotePick !== undefined },
                          afterNotePick &&
                            ((picked) => {
                              if (picked && picked !== reached.uri) {
                                changeModel(picked);
                                afterNotePick.onPick(picked);
                              }
                            }),
                        );
                      }}
                      onChoiceChange={onModelChoiceChange}
                      onChoiceClosed={() => {
                        promptEditorRef.current?.focus();
                      }}
                      onClose={() => {
                        setPickerOpen(false);
                        setAfterNotePick(undefined);
                        // A model picked just now is not in `modelURI` until
                        // the next render.
                        if (modelURI || hasPicked.current) {
                          promptEditorRef.current?.focus();
                        }
                        hasPicked.current = false;
                      }}
                      onOpenChange={(open) => {
                        setPickerOpen(open);
                        // Opened from the box itself, a pick only changes the model.
                        if (open) {
                          setAfterNotePick(undefined);
                        }
                        if (open && worthAskingAgain(modelsData)) {
                          void modelsRefetch();
                        }
                      }}
                      onValueChange={(uri, picked) => {
                        hasPicked.current = true;
                        setAfterNotePick(undefined);
                        changeModel(uri, picked);
                        if (afterNotePick && uri !== reached.uri) {
                          afterNotePick.onPick(uri);
                        }
                      }}
                      open={pickerOpen}
                      selectedModel={selectedModel}
                      signedOut={signedOutAccounts}
                    />
                  )}

                  {/* While dictating: Cancel, the wave, and Done where the
                  microphone was. Send stays, and sends once the words land,
                  as Enter does. */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <DictationControls
                      accelerator={WINDOW_SHORTCUTS.dictate.accelerator}
                      dictation={dictation}
                      disabled={isSlowSend}
                      escapeCancels
                      waveClassName="@max-sm/composer:w-12"
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={stop ? "Stop" : goLabel}
                          className="size-8 shrink-0 rounded-full p-0 disabled:opacity-100"
                          // A send the note holds back still answers a
                          // click, by flashing the note.
                          disabled={
                            !stop &&
                            (dictating
                              ? dictation.phase.kind === "starting" ||
                                isSendingDictation ||
                                isLoading
                              : !canSubmit &&
                                !onGo &&
                                !(
                                  holdsSend &&
                                  hasSomethingToSend &&
                                  !isLoading
                                ))
                          }
                          // The button is Stop as soon as it has sent, so
                          // neither a double click on Send nor Return held
                          // on it goes on to stop the chat.
                          onKeyDown={(event) => {
                            if (event.repeat) {
                              event.preventDefault();
                            }
                          }}
                          onClick={
                            (stop &&
                              ((event) => {
                                if (event.detail !== 2) {
                                  stop();
                                }
                              })) ||
                            (!dictating && onGo) ||
                            (() => {
                              send();
                            })
                          }
                          variant="brand"
                        >
                          {stop ? (
                            <SendStopIcon className="size-5" isStop />
                          ) : isSlowSend || isSendingDictation ? (
                            <Spinner className="size-5" delay={0} />
                          ) : goSearches ? (
                            <MagnifyingGlassIcon className="size-5" />
                          ) : onGo ? (
                            <ArrowRightIcon className="size-5" />
                          ) : showsWhenDone ? (
                            <ClockIcon
                              aria-label="Sends when done"
                              className="size-5"
                            />
                          ) : (
                            <SendStopIcon className="size-5" isStop={false} />
                          )}
                        </Button>
                      </TooltipTrigger>
                      {stop ? (
                        <TooltipContent className="flex items-center gap-2">
                          Stop
                          <ShortcutKeys accelerator={STOP_CHAT.accelerator} />
                        </TooltipContent>
                      ) : dictating ? (
                        <TooltipContent className="flex items-center gap-2">
                          Send
                          <ShortcutKeys accelerator="Enter" />
                        </TooltipContent>
                      ) : canSendNow && !onGo ? (
                        <TooltipContent className="grid grid-cols-[auto_auto] items-center gap-x-3 gap-y-1">
                          {goLabel}
                          <ShortcutKeys accelerator="Enter" />
                          Send when done
                          <ShortcutKeys accelerator={SEND_WHEN_DONE_KEYS} />
                          Stop and send
                          <ShortcutKeys accelerator="CmdOrCtrl+Enter" />
                        </TooltipContent>
                      ) : (
                        <TooltipContent className="flex items-center gap-2">
                          {goLabel}
                          <ShortcutKeys
                            accelerator={
                              goSearches ? "CmdOrCtrl+Enter" : "Enter"
                            }
                          />
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </div>
                </>
              }
              start={
                <>
                  {addMenu && (
                    <ComposerAddMenu
                      actions={actions}
                      disabled={isSlowSend}
                      onNewSkill={() => {
                        if (promptEditorRef.current) {
                          startMessageIn(
                            promptEditorRef.current,
                            NEW_SKILL_ASK,
                          );
                        }
                      }}
                      onReturnFocus={() => {
                        promptEditorRef.current?.focus();
                      }}
                      onSelectSkill={(skill) => {
                        promptEditorRef.current?.insertText(
                          skillMentionToken(skill.id),
                        );
                      }}
                      onViewChange={setMenuView}
                      places={composerPlaces}
                      skills={userInvocableSkills}
                      triggerClassName="size-7 rounded-full [&_svg]:size-4"
                      view={menuView}
                    />
                  )}
                  {besidePlus}
                </>
              }
            />
          }
          actionsInto={actionsInto}
          attachments={
            (goingAlong ||
              lead ||
              hasAttachmentsLead ||
              attachedItems.length > 0) && (
              // A file lands in the corner of a box the user is looking away
              // from, at the caret, so it grows into place rather than appearing
              // there. `initial={false}`: the first one is carried in by the row
              // fading in around it, and does not need a second motion of its own.
              // Every child here needs a key of its own: presence tells them
              // apart by key, and two keyless ones read as the same child.
              <AnimatePresence initial={false}>
                <Fragment key="going-along">{goingAlong}</Fragment>
                <Fragment key="lead">{lead}</Fragment>
                <Fragment key="attachments-lead">{attachmentsLead}</Fragment>
                {attachedItems.map((item) => (
                  <ChipPresence key={item.id}>
                    {item.type === "folder" ? (
                      <AttachedItemPreview
                        hostPath={item.path}
                        icon={<SystemFolderIcon className="size-4 shrink-0" />}
                        isSelected={shownPath === item.path}
                        label={shownName(item.path)}
                        target={{
                          kind: "path",
                          path: asFolderPath(item.path),
                        }}
                        {...(onShowItem
                          ? {
                              onClick: () => {
                                onShowItem({
                                  kind: "folder",
                                  path: item.path,
                                });
                              },
                            }
                          : {})}
                        onRemove={() => {
                          removeAttachedItem(item.id);
                        }}
                        tooltip={displayPath(item.path)}
                      />
                    ) : (
                      <AttachedFilePreview
                        filename={item.name}
                        {...("path" in item ? { hostPath: item.path } : {})}
                        isSelected={"path" in item && shownPath === item.path}
                        mimeType={item.mimeType}
                        onClick={() => {
                          // On disk, it shows where the host shows what goes
                          // with the message; only bytes pasted in open large.
                          if (onShowItem && "path" in item) {
                            onShowItem({ kind: "file", path: item.path });
                          } else if (item.url) {
                            setLookAt(
                              lookTargetOf({
                                filename: item.name,
                                ...("path" in item
                                  ? { hostPath: item.path }
                                  : {}),
                                mimeType: item.mimeType,
                                url: item.url,
                              }),
                            );
                          }
                        }}
                        onRemove={() => {
                          removeAttachedItem(item.id);
                        }}
                        size={item.size}
                        url={item.url}
                      />
                    )}
                  </ChipPresence>
                ))}
              </AnimatePresence>
            )
          }
          emptied={emptied}
          folds={hasNothing ? folds : undefined}
          maxHeight={maxHeight}
          overlay={overlay}
          ref={setComposerBounds}
        >
          {/* Keyed by draft: the editor reads its text once, at mount, so a
            surface that swaps which draft it is composing (one skill page to
            the next) needs a new editor rather than a new prop. */}
          <PromptEditor
            apps={composerApps}
            autoFocus={autoFocus}
            bounds={composerBounds}
            commands={commands}
            defaultValue={value}
            onMenuOpenChange={onMenuOpenChange}
            onNameProject={onNameProject}
            projects={composerProjects}
            dictating={dictating}
            // The words being heard show where they will land.
            dictatingWords={dictating ? landingWords(dictation) : undefined}
            disabled={isLoading}
            key={draftKeyed}
            onChange={setValue}
            onEscape={dictating ? undefined : onEscape}
            onUpFromEmpty={dictating ? undefined : onUpFromEmpty}
            onCommandEnter={
              hasNothing
                ? onCommandEnterWhenEmpty
                : canSendNow
                  ? () => {
                      send("interrupt");
                    }
                  : undefined
            }
            onShiftCommandEnter={
              canSendNow && !hasNothing && !onGo
                ? () => {
                    send("whenDone");
                  }
                : undefined
            }
            onPaste={handlePaste}
            onShowQuote={onShowQuote}
            onSubmit={() => {
              send();
            }}
            opensAddresses={opensAddresses}
            placeholder={placeholder}
            prefilled={prefilled}
            ref={promptEditorRef}
            skills={userInvocableSkills}
          />
        </ComposerFrame>
      </FileDropRegion>

      <input
        className="hidden"
        multiple
        onChange={handleFileSelect}
        ref={fileInputRef}
        type="file"
      />
    </div>
  );
};

/** What a message of attachments alone asks for: "Review the 2 attached files and attached folder." */
function reviewAttachedWords(files: number, folders: number): string {
  const attached = (count: number, noun: string) =>
    count === 1 ? `attached ${noun}` : `${count} attached ${noun}s`;
  return `Review the ${[
    ...(files > 0 ? [attached(files, "file")] : []),
    ...(folders > 0 ? [attached(folders, "folder")] : []),
  ].join(" and ")}.`;
}
