import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { displayLocale } from "@/client/lib/display-locale";
import {
  type AttachedImage,
  feedbackDraftAtom,
  type FeedbackDraft,
  type FeedbackRequest,
  type FeedbackWriteup,
  isFeedbackWaiting,
  newFeedbackDraft,
  openReportDialog,
} from "@/client/atoms/report-dialog";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  discardFeedback,
  feedbackSendId,
  forgetTypedFeedback,
  forgetUnsentFeedback,
  keepTypedFeedback,
  keepUnsentFeedback,
} from "@/client/lib/problem-reports";
import { Button } from "@/client/components/ui/button";
import {
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Skeleton } from "@/client/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/client/components/ui/tabs";
import { AttachedItemPreview } from "@/client/components/attached-item-preview";
import { nextPaint } from "@/client/components/captures/capture-store";
import {
  DictationControls,
  DictationReadout,
  useCanDictate,
  useDictatedText,
} from "@/client/components/dictation-controls";
import { SendKeys } from "@/client/components/send-keys";
import { Textarea } from "@/client/components/ui/textarea";
import { isDictating } from "@/client/hooks/use-dictation";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { ActionIcon } from "@/client/components/activity/activity-icons";
import {
  useHistoryWords,
  useIconsByName,
} from "@/client/components/activity/icons-by-name";
import { actionText, type ShownAction } from "@/shared/activity-timeline";
import {
  aboutFields,
  chatGroups,
  eventFields,
  type GroupItem,
  REDACTION,
  type RecordField,
  type RecordGroup,
  type RecordRow,
} from "@/client/lib/feedback-records";
import { shouldAttachClipboardItem } from "@/client/lib/paste-clipboard";
import { takeSendKey } from "@/client/lib/send-key";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  checkFeedbackImages,
  FEEDBACK_IMAGE_TYPES,
  IMAGE_HEAD_BYTES,
  MAX_FEEDBACK_IMAGES,
} from "@/shared/feedback-images";
import {
  FEEDBACK_ACTIONS_MS,
  type FeedbackDescription,
  type FeedbackItem,
  type FeedbackTag,
  MAX_REPORT_TITLE,
  ReportInputSchema,
} from "@/shared/problem-reports";
import { Input } from "@/client/components/ui/input";
import { Fold, TurningCaret } from "@/client/components/ui/fold";
import {
  buildDescription,
  type Capture,
  type CaptureBuild,
  captureUrl,
  isSameBuild,
} from "@/shared/captures";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { shownName, APP_NAME } from "@instrument-org/shared";
import {
  ActionSchema,
  type ChatId,
  ChatIdSchema,
} from "@instrument-org/workspace/client";

import { appTabsAtom } from "@/client/components/window/app-tabs";
import { onScreenOf, screenKindOf } from "@/client/components/window/on-screen";
import { matchScreen } from "@/shared/window/window-href";
import {
  groupOnScreenAtom,
  windowTabsAtom,
} from "@/client/components/window/window-tabs";
import { type OnScreen } from "@/shared/problem-reports";

import {
  CapturePicker,
  NoteWithAttachments,
  type RemovedPart,
} from "./feedback-attachments";
import { type ExceptionEvent } from "@instrument-org/shared/exceptions";
import { type Icon } from "@phosphor-icons/react";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { BugIcon } from "@phosphor-icons/react/Bug";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { DotsThreeCircleIcon } from "@phosphor-icons/react/DotsThreeCircle";
import { HourglassIcon } from "@phosphor-icons/react/Hourglass";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { MegaphoneSimpleIcon } from "@phosphor-icons/react/MegaphoneSimple";
import { MinusIcon } from "@phosphor-icons/react/Minus";
import { PaintBrushIcon } from "@phosphor-icons/react/PaintBrush";
import { ShootingStarIcon } from "@phosphor-icons/react/ShootingStar";
import { SmileyMehIcon } from "@phosphor-icons/react/SmileyMeh";
import { ThumbsDownIcon } from "@phosphor-icons/react/ThumbsDown";
import { ThumbsUpIcon } from "@phosphor-icons/react/ThumbsUp";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtom, useStore } from "jotai";
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";

/** A write-up as one file of what goes, sent like the rest; the first is `writeup.md`, the next `writeup-2.md`. */
function writeupItem(writeup: FeedbackWriteup, index: number): FeedbackItem {
  const content = `# ${writeup.title}\n\n${writeup.text}\n`;
  const id = index === 0 ? "writeup" : `writeup-${index + 1}`;
  return {
    bytes: new TextEncoder().encode(content).byteLength,
    files: [{ content, path: `${id}.md` }],
    id,
    kind: "writeup",
    label: `${id}.md`,
  };
}

/** One short column; what goes is read on a page of its own at this height. */
const DIALOG_WIDTH = "38rem";

/** A chip here opens a page of what it sends, so it brightens under the pointer as a button does. */
const CHIP_PRESSABLE = "hover:bg-foreground/9 hover:ring-foreground/20";
const REVIEW_HEIGHT = "40rem";

/**
 * A review page's line: every page lists what goes as plain rows of one
 * height, what it is at the left and a quieter word or time at the right.
 * Only a row that opens answers the pointer.
 */
const REVIEW_ROW =
  "flex h-9 w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-[13px]";
/** A name over a run of a review page's rows. */
const REVIEW_HEADING =
  "px-3 pt-2.5 pb-2 text-xs leading-4 text-muted-foreground";
/** A run of rows with a hairline over each, from the first word to the last. */
const REVIEW_LINED =
  "mx-3 flex flex-col divide-y divide-border/70 border-t border-border/70";
/** A row of such a run, which opens: its words dim under the pointer. */
const REVIEW_LINED_ROW = cn(
  REVIEW_ROW,
  "rounded-none px-0 hover:text-foreground/70",
);
/** What opens under a row: a quiet fill, with no edge of its own. */
const REVIEW_INSET = "mx-3 mb-1.5 rounded-lg bg-muted/60 px-3.5 py-2.5";

const NOTE_MAX_LENGTH = 5000;

/**
 * How long a Send pressed before the dialog finished gathering waits for it,
 * after which the note and images go alone.
 */
const GATHER_WAIT_MS = 15_000;

/** The tags as the dialog offers them, with the question each one's note answers. */
const TAGS: readonly {
  label: string;
  placeholder?: string;
  tag: FeedbackTag;
}[] = [
  { label: "Good result", placeholder: "What worked well?", tag: "good" },
  {
    label: "Okay result",
    placeholder: "What could have gone better?",
    tag: "okay",
  },
  { label: "Bad result", placeholder: "What went wrong?", tag: "bad" },
  { label: "Bug", tag: "bug" },
  { label: "Too slow", placeholder: "What took too long?", tag: "slow" },
  { label: "Idea", placeholder: "What’s your idea?", tag: "idea" },
  {
    label: "Polish",
    // copy: neil
    placeholder: "What could feel better?",
    tag: "polish",
  },
  { label: "Other", tag: "other" },
];

/** Each tag's mark on its tile. */
const TAG_ICONS = {
  bad: ThumbsDownIcon,
  bug: BugIcon,
  good: ThumbsUpIcon,
  idea: ShootingStarIcon,
  okay: SmileyMehIcon,
  other: DotsThreeCircleIcon,
  polish: PaintBrushIcon,
  slow: HourglassIcon,
} as const satisfies Record<FeedbackTag, Icon>;

/**
 * What a write-up is called over its card and on its page, by the tag
 * picked, with the mark beside it.
 */
function writeupHeading(tag: FeedbackTag | undefined): {
  icon: Icon;
  label: string;
} {
  switch (tag) {
    case "bad": {
      return { icon: MegaphoneSimpleIcon, label: "What went wrong" };
    }
    case "bug": {
      return { icon: BugIcon, label: "What went wrong" };
    }
    case "good": {
      return { icon: MegaphoneSimpleIcon, label: "What worked" };
    }
    case "idea": {
      return { icon: ShootingStarIcon, label: "Your idea" };
    }
    case "polish": {
      return { icon: PaintBrushIcon, label: "What to polish" };
    }
    case "slow": {
      return { icon: HourglassIcon, label: "What’s slow" };
    }
    case "okay":
    case "other":
    case undefined: {
      return { icon: MegaphoneSimpleIcon, label: "Your feedback" };
    }
  }
}

/** A write-up's text as one run of plain words, for its card. */
function writeupPreview(text: string) {
  return stripMarkdown(text).replace(/\s+/g, " ").trim();
}

/** A PNG data URL as a file to attach. */
function pngFile(dataUrl: string, name: string) {
  const bytes = Uint8Array.from(
    atob(dataUrl.slice(dataUrl.indexOf(",") + 1)),
    (each) => each.charCodeAt(0),
  );
  return new File([bytes], name, { type: "image/png" });
}

/**
 * How long a screenshot waits after the window draws with the dialog
 * hidden, as a developer capture waits for its thumbnail: drawn is not yet on
 * screen, and `capturePage` copies what is on screen.
 */
const PRESENT_MS = 80;

function readDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("The image couldn’t be read"));
    });
    reader.readAsDataURL(file);
  });
}

/**
 * The files offered that can be attached after `already` images, each with
 * an id and its picture, and a line for each one left out.
 */
async function offerImages(already: number, files: readonly File[]) {
  const candidates = await Promise.all(
    files.map(async (file) => ({
      file,
      head: new Uint8Array(await file.slice(0, IMAGE_HEAD_BYTES).arrayBuffer()),
      id: crypto.randomUUID(),
      name: file.name || "Pasted image",
      size: file.size,
    })),
  );
  const { accepted, problems } = checkFeedbackImages(already, candidates);
  return {
    accepted: await Promise.all(
      accepted.map(
        async ({ file, id, name, size }): Promise<AttachedImage> => ({
          file,
          id,
          name,
          size,
          src: await readDataUrl(file),
        }),
      ),
    ),
    problems,
  };
}

/** The captures picked, as images to attach after `already`, each still knowing its capture. */
async function offerCaptures(already: number, captures: readonly Capture[]) {
  const files = await Promise.all(
    captures.map(async (capture) => {
      const response = await fetch(captureUrl(capture));
      if (!response.ok) {
        throw new Error(`Couldn’t read ${capture.name}`);
      }
      const blob = await response.blob();
      return {
        capture,
        file: new File([blob], capture.name, { type: "image/png" }),
      };
    }),
  );
  const { accepted, problems } = await offerImages(
    already,
    files.map((each) => each.file),
  );
  return {
    accepted: accepted.map((image) => ({
      ...image,
      capture: files.find((each) => each.file === image.file)?.capture,
    })),
    problems,
  };
}

/** The chat the first of these captures was taken in, when one was. */
function chatTakenIn(images: readonly AttachedImage[]): ChatId | undefined {
  const takenIn = images.find((image) => image.capture?.meta?.chatId)?.capture
    ?.meta?.chatId;
  const parsed = ChatIdSchema.safeParse(takenIn);
  return parsed.success ? parsed.data : undefined;
}

/** A part of what goes, as the dialog shows it (a card, or a chip in the box) and its review page shows it. */
type Part = {
  item: FeedbackItem;
  line: string;
  /** Whether it goes, for a part the person may take out. */
  sending?: { on: boolean; set: (on: boolean) => void };
  title: string;
};

/** What goes with the note, a part each, in the order the dialog shows them. */
function partsOf({
  described,
  sendActions,
  sendChat,
  tag,
  writeups,
  yourComputer,
}: {
  described: FeedbackDescription | undefined;
  sendActions: NonNullable<Part["sending"]>;
  sendChat: NonNullable<Part["sending"]>;
  tag: FeedbackTag | undefined;
  writeups: readonly FeedbackWriteup[];
  yourComputer: string;
}): Part[] {
  const chat = described?.chat;
  return [
    ...writeups.map((writeup, index) => ({
      item: writeupItem(writeup, index),
      line: writeup.title,
      title: writeupHeading(tag).label,
    })),
    ...(chat
      ? [
          {
            item: chat.item,
            line: chat.title,
            sending: sendChat,
            title: "The chat",
          },
        ]
      : []),
    ...(described?.actions
      ? [
          {
            item: described.actions,
            line: `The last ${FEEDBACK_ACTIONS_MS / 60_000} minutes, without file or page names.`,
            sending: sendActions,
            title: "Recent activity",
          },
        ]
      : []),
    ...(described
      ? [
          {
            item:
              chat && sendChat.on === false
                ? (described.diagnosticsWithoutChat ?? described.diagnostics)
                : described.diagnostics,
            line: `${APP_NAME}’s version, ${yourComputer} and recent errors.`,
            title: "Diagnostics",
          },
        ]
      : []),
  ];
}

function itemsGoing(parts: readonly Part[]) {
  return parts.flatMap((part) =>
    part.sending?.on === false ? [] : [part.item],
  );
}

/** A part's mark on its chip and in the plus's menu. */
function PartIcon({ kind }: { kind: FeedbackItem["kind"] }) {
  const Mark =
    kind === "chat"
      ? ChatCircleIcon
      : kind === "actions"
        ? ClockCounterClockwiseIcon
        : InfoIcon;
  return <Mark className="size-4" />;
}

/** A part's name on its chip: the chat by its title, out of the quotes it is listed in. */
function chipLabel(part: Part) {
  return part.item.kind === "chat"
    ? part.line.replace(/^“(.*)”$/su, "$1")
    : part.title;
}

/**
 * Feedback: the agent's write-up as a card over the box, named by the tag
 * picked, then the box as the chat's is: what goes with the note as chips at
 * its top (the images, the chat when there is one, what the person did in the
 * app, and the diagnostics), the note, and the plus. A card or a chip opens a
 * page that shows its part as it will be sent. Everything shown goes; the
 * chat and what the person did go until their chip is removed, and the plus
 * puts them back.
 */
export function FeedbackDialogContent({
  onClose,
  onExitComplete,
  request,
}: {
  onClose: () => void;
  onExitComplete: () => void;
  request: FeedbackRequest;
}) {
  // What is written lives in the draft rather than here, so the dialog can
  // go and come back with it: Minimize, Escape, a click outside or Back put
  // it down to its bar along the window's foot.
  const [stored, setDraft] = useAtom(feedbackDraftAtom);
  const [blank] = useState(() => newFeedbackDraft(request));
  const draft = stored?.request === request ? stored : blank;
  const update = (
    change:
      | ((current: FeedbackDraft) => Partial<FeedbackDraft>)
      | Partial<FeedbackDraft>,
  ) => {
    setDraft((current) => {
      const base = current?.request === request ? current : blank;
      return {
        ...base,
        ...(typeof change === "function" ? change(base) : change),
      };
    });
  };
  const { captureChat, images, note, sendActions, sendChat, tag } = draft;
  const setNote = (value: string) => {
    update({ note: value });
    keepTypedFeedback({ ...draft, note: value });
  };
  const noteDictation = useDictatedText({
    maxLength: NOTE_MAX_LENGTH,
    onChange: setNote,
    surface: "report",
    value: note,
  });
  const canDictate = useCanDictate();
  /** The part or image whose page is up: a part's item id, or `image:` and an image's id. */
  const [viewing, setViewing] = useState<string | null>(null);
  /** Whether the dialog is hidden for a screenshot of the app. */
  const [shooting, setShooting] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [imageProblems, setImageProblems] = useState<string[]>([]);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [pickingCaptures, setPickingCaptures] = useState(false);
  const chatId = draft.chatId ?? captureChat;
  // What the window showed as feedback started, read before the dialog
  // covers anything and kept with the draft, so a draft brought back from
  // its bar elsewhere still says where it started.
  const store = useStore();
  const [onScreen] = useState(() => draft.onScreen ?? onScreenNow(store));
  const keptOnScreen = useRef(false);
  useEffect(() => {
    if (keptOnScreen.current || draft.onScreen !== undefined || !onScreen) {
      return;
    }
    keptOnScreen.current = true;
    update({ onScreen });
  });
  const isDeveloperMode = useDeveloperMode();
  const { data: build } = useQuery({
    ...rpcClient.captures.build.queryOptions(),
    enabled: isDeveloperMode,
  });
  const { thisComputer } = osConventions();
  const yourComputer = thisComputer.replace(/^this /, "your ");

  const addImages = async (files: readonly File[]) => {
    if (files.length === 0) {
      return;
    }
    const { accepted, problems } = await offerImages(images.length, files);
    update((current) => ({ images: [...current.images, ...accepted] }));
    setImageProblems(problems);
  };

  const addCaptures = async (captures: readonly Capture[]) => {
    const offered = await offerCaptures(images.length, captures).catch(
      (error: unknown) => {
        setImageProblems([
          error instanceof Error ? error.message : String(error),
        ]);
        return undefined;
      },
    );
    if (!offered) {
      return;
    }
    update((current) => ({
      images: [...current.images, ...offered.accepted],
    }));
    setImageProblems(offered.problems);
    const takenIn = chatTakenIn(offered.accepted);
    if (!chatId && takenIn) {
      update({ captureChat: takenIn });
    }
  };

  const removeImage = (id: string) => {
    const removed = images.find((image) => image.id === id);
    const rest = images.filter((image) => image.id !== id);
    update({ images: rest });
    setImageProblems([]);
    // The chat a capture brought leaves with the last capture taken in it.
    if (
      captureChat &&
      removed?.capture?.meta?.chatId === captureChat &&
      !rest.some((image) => image.capture?.meta?.chatId === captureChat)
    ) {
      update({ captureChat: undefined });
    }
  };

  // Captures a request brought go in once each, as if picked; the chat the
  // first was taken in comes with them.
  const taking = useRef(new Set<Capture>());
  useEffect(() => {
    const fresh = draft.pendingCaptures.filter(
      (capture) => !taking.current.has(capture),
    );
    if (fresh.length === 0) {
      return;
    }
    for (const capture of fresh) {
      taking.current.add(capture);
    }
    void addCaptures(fresh).then(() => {
      update((current) => ({
        pendingCaptures: current.pendingCaptures.filter(
          (capture) => !fresh.includes(capture),
        ),
      }));
    });
  });

  // Pictures a request brought go in once each, as if pasted.
  const attaching = useRef(new Set<File>());
  useEffect(() => {
    const fresh = draft.pendingPictures.filter(
      (picture) => !attaching.current.has(picture),
    );
    if (fresh.length === 0) {
      return;
    }
    for (const picture of fresh) {
      attaching.current.add(picture);
    }
    void addImages(fresh).then(() => {
      update((current) => ({
        pendingPictures: current.pendingPictures.filter(
          (picture) => !fresh.includes(picture),
        ),
      }));
    });
  });

  // Read once per opening, and again for a chat a capture brings: what the
  // dialog shows is what Send sends.
  const described = useQuery({
    ...rpcClient.problems.describeFeedback.queryOptions({
      input: { chatId, onScreen },
    }),
    gcTime: 0,
    staleTime: Infinity,
  });

  // The write-ups as they will be sent, for the dialog to show. Send pressed
  // before they are in sends them as written, and main redacts them the same.
  const redacted = useQuery({
    ...rpcClient.problems.writeups.queryOptions({ input: draft.writeups }),
    enabled: draft.writeups.length > 0,
    gcTime: 0,
    staleTime: Infinity,
  });
  const writeups = redacted.data ?? draft.writeups;

  const sendActionsSwitch = {
    on: sendActions,
    set: (on: boolean) => {
      update({ sendActions: on });
    },
  };
  const sendChatSwitch = {
    on: sendChat,
    set: (on: boolean) => {
      update({ sendChat: on });
    },
  };
  const parts = partsOf({
    described: described.data,
    sendActions: sendActionsSwitch,
    sendChat: sendChatSwitch,
    tag,
    writeups,
    yourComputer,
  });
  const reviewed = parts.find((part) => part.item.id === viewing);
  const reviewedImage = images.find((image) => `image:${image.id}` === viewing);
  const reviewing = reviewed !== undefined || reviewedImage !== undefined;

  // The dialog and its dim layer leave the picture: hidden, drawn, and given
  // a moment to reach the screen before the window is copied.
  const takeScreenshot = async () => {
    setShooting(true);
    await nextPaint();
    await new Promise((resolve) => {
      // oxlint-disable-next-line studio/no-loose-timers -- no event says a frame is on screen; resolving late only delays the screenshot
      setTimeout(resolve, PRESENT_MS);
    });
    const png = await rpcClient.problems.screenshotWindow
      .call()
      .catch((error: unknown) => {
        setImageProblems([
          error instanceof Error ? error.message : String(error),
        ]);
        return undefined;
      });
    setShooting(false);
    noteRef.current?.focus();
    if (!png) {
      return;
    }
    const { accepted, problems } = await offerImages(images.length, [
      pngFile(png, "Screenshot.png"),
    ]);
    update((current) => ({
      images: [
        ...current.images,
        ...accepted.map((image) => ({ ...image, screenshot: true })),
      ],
    }));
    setImageProblems(problems);
  };

  // What goes once the dialog has gathered it. Send pressed before then
  // gathers it again for the toast, since closing the dialog drops this
  // query, and never waits on it for long.
  const itemsToSend = async () => {
    if (!described.isPending) {
      return itemsGoing(parts);
    }
    const gathered = await Promise.race([
      rpcClient.problems.describeFeedback
        .call({ chatId, onScreen })
        .catch(() => undefined),
      new Promise<undefined>((resolve) => {
        setTimeout(resolve, GATHER_WAIT_MS);
      }),
    ]);
    return itemsGoing(
      partsOf({
        described: gathered,
        sendActions: sendActionsSwitch,
        sendChat: sendChatSwitch,
        tag,
        writeups,
        yourComputer,
      }),
    );
  };

  // The dialog gets out of the way at once, and the toast follows the send.
  const send = () => {
    const trimmed = note.trim();
    const captures = images.flatMap((image) =>
      image.capture?.meta
        ? [{ image: image.name, meta: image.capture.meta }]
        : [],
    );
    const feedback = {
      answerTo: draft.answerTo,
      ...(captures.length > 0 && { captures }),
      images: images.map((image) => ({ data: image.file, name: image.name })),
      note: trimmed || undefined,
      // An address that isn't one is left off rather than holding up the send.
      ...(replyAddress &&
        ReportInputSchema.shape.reply_to.safeParse(replyTo.trim()).success && {
          replyTo: replyTo.trim(),
        }),
      surface: request.surface,
      tag,
      title:
        trimmed.split("\n")[0]?.slice(0, MAX_REPORT_TITLE) ||
        writeups[0]?.title ||
        (chatId ? "Feedback about a chat" : "Feedback"),
    };
    const sending = { ...draft, finished: true };
    setDraft(sending);
    keepUnsentFeedback(draft);
    forgetTypedFeedback();
    onClose();
    toast.work({
      done: "Thanks! Feedback sent.",
      failed: "Couldn’t send your feedback",
      onDone: () => {
        setDraft((current) =>
          current?.request === request
            ? { ...current, finished: true }
            : current,
        );
        forgetUnsentFeedback();
        for (const heard of draft.onSent) {
          heard();
        }
      },
      run: async () => {
        try {
          await rpcClient.problems.sendFeedback.call({
            ...feedback,
            items: await itemsToSend(),
            sendId: await feedbackSendId(draft, replyTo.trim()),
          });
        } catch (error) {
          // A send that fails puts the draft back on its bar, so what was
          // written outlives the toast, unless newer feedback is waiting.
          setDraft((current) =>
            isFeedbackWaiting(current)
              ? current
              : { ...sending, finished: false },
          );
          throw error;
        }
      },
      running: "Sending your feedback…",
    });
  };

  // Back (a thumb button, a swipe, the History menu) leaves the review for
  // the form, as it leaves a page inside Settings.
  useModalBack(() => {
    setViewing(null);
  }, reviewing);

  const replyAddress = useQuery(
    rpcClient.problems.replyAddress.queryOptions({ input: { chatId } }),
  ).data;
  const replyTo = draft.replyTo ?? replyAddress?.address ?? "";

  const unread = described.error ?? redacted.error;
  const problem = unread
    ? `Couldn’t gather what goes with your feedback: ${unread.message}`
    : undefined;

  // Waits for dictated words, so the note goes with them.
  const canSend = !isDictating(noteDictation.phase);
  const sendButton = (
    <Button disabled={!canSend} onClick={send} variant="brand">
      Send
      <SendKeys />
    </Button>
  );

  const discard = () => {
    discardFeedback(draft);
    onClose();
  };

  // One `DialogContent` for the form and the review, so moving
  // between them swaps what is inside rather than opening the dialog again.
  return (
    <DialogContent
      className={cn(
        "flex flex-col gap-0 p-0",
        // At once: the content's `duration-200` would otherwise fade its
        // visibility over the wait, and it would still be in the picture.
        shooting && "invisible transition-none",
      )}
      edits={isFeedbackWaiting(draft) ? "kept" : undefined}
      maxHeight={REVIEW_HEIGHT}
      maxWidth={DIALOG_WIDTH}
      onDragOver={(event) => {
        if (reviewing) {
          return;
        }
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (reviewing) {
          return;
        }
        if (event.dataTransfer.files.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          void addImages([...event.dataTransfer.files]);
        }
      }}
      // Escape on the review goes back to the form rather than closing.
      onEscapeKeyDown={(event) => {
        if (reviewing) {
          event.preventDefault();
          setViewing(null);
        }
      }}
      onExitComplete={onExitComplete}
      onPaste={(event) => {
        if (reviewing) {
          return;
        }
        const text = event.clipboardData.getData("text/plain");
        const files = [...event.clipboardData.items]
          .filter((item) => {
            const file = item.getAsFile();
            return shouldAttachClipboardItem({
              hasText: text.trim().length > 0,
              isOnDisk:
                file !== null && window.api.getFilePath(file).length > 0,
              item,
            });
          })
          .flatMap((item) => item.getAsFile() ?? []);
        if (files.length > 0) {
          event.preventDefault();
          void addImages(files);
        }
      }}
      overlayClassName={shooting ? "invisible" : undefined}
      showCloseButton={false}
      style={reviewing ? { height: REVIEW_HEIGHT } : undefined}
    >
      {reviewed ? (
        <Review
          onBack={() => {
            setViewing(null);
          }}
          part={reviewed}
          readAt={described.dataUpdatedAt}
        />
      ) : reviewedImage ? (
        <ImageReview
          image={reviewedImage}
          onBack={() => {
            setViewing(null);
          }}
        />
      ) : (
        <>
          <div className="absolute top-3 right-3 flex items-center gap-0.5">
            <HeadButton label="Minimize" onClick={onClose}>
              <MinusIcon className="size-4" />
            </HeadButton>
            <HeadButton label="Discard" onClick={discard}>
              <XIcon className="size-4" />
            </HeadButton>
          </div>
          <div className="flex shrink-0 flex-col gap-2 px-6 pt-5.5 pb-4.5 short:pt-4 short:pb-3">
            {/* Only the title shares a line with the corner buttons; the description runs under them. */}
            <DialogTitle className="pr-14">Send feedback</DialogTitle>
            {/* copy: neil */}
            <DialogDescription className="text-[13px] leading-5 text-pretty">
              {/* A short window has room for one line, so the first sentence waits for a taller one. */}
              <span className="short:hidden">
                We read every submission, and ship improvements daily.{" "}
              </span>
              Only the {APP_NAME} team will see what you share.
            </DialogDescription>
          </div>
          {draft.offered && (
            <OfferedElsewhere
              onKeep={() => {
                update({ offered: undefined });
              }}
              onStartNew={() => {
                const { offered } = draft;
                if (offered) {
                  discardFeedback(draft);
                  openReportDialog(offered);
                }
              }}
            />
          )}

          <DialogBody className="mx-0 flex flex-col gap-3.5">
            <div className="grid shrink-0 grid-cols-4 gap-1.5 short:gap-1">
              {TAGS.map((each) => {
                const Mark = TAG_ICONS[each.tag];
                const isPicked = tag === each.tag;
                return (
                  <button
                    aria-pressed={isPicked}
                    className={cn(
                      "flex h-10 min-w-0 items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium outline-none short:h-7 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      // Picked as an app is in setup: a teal edge over a faint wash.
                      isPicked
                        ? "bg-brand-500/10 text-foreground inset-ring inset-ring-brand-600 dark:bg-brand-500/12 dark:inset-ring-brand-400/70"
                        : "bg-foreground/5 text-foreground/80 hover:bg-foreground/9 hover:text-foreground",
                    )}
                    key={each.tag}
                    onClick={() => {
                      const picked = isPicked ? undefined : each.tag;
                      update({ tag: picked });
                      keepTypedFeedback({ ...draft, tag: picked });
                    }}
                    // A click leaves the caret in the note.
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    type="button"
                  >
                    <Mark className="size-4 shrink-0" />
                    <span className="min-w-0 truncate">{each.label}</span>
                  </button>
                );
              })}
            </div>

            {/* `min-h-0`: the note gives up its room before the body scrolls. */}
            <div className="flex min-h-0 flex-col gap-2">
              {parts.flatMap((part) =>
                part.item.kind === "writeup" ? (
                  redacted.data ? (
                    <WriteupCard
                      key={part.item.id}
                      onOpen={() => {
                        setViewing(part.item.id);
                      }}
                      tag={tag}
                      text={part.item.files[0]?.content ?? ""}
                      title={part.line}
                    />
                  ) : (
                    <Skeleton
                      className="h-20 shrink-0 rounded-xl"
                      key={part.item.id}
                    />
                  )
                ) : (
                  []
                ),
              )}
              <NoteWithAttachments
                build={isDeveloperMode ? build : undefined}
                canAdd={images.length < MAX_FEEDBACK_IMAGES}
                chips={
                  <>
                    {images.map((image) => (
                      <ImageChip
                        build={isDeveloperMode ? build : undefined}
                        image={image}
                        key={image.id}
                        onOpen={() => {
                          setViewing(`image:${image.id}`);
                        }}
                        onRemove={() => {
                          removeImage(image.id);
                        }}
                      />
                    ))}
                    {described.isPending
                      ? (chatId
                          ? ["chat", "diagnostics"]
                          : ["diagnostics"]
                        ).map((id) => (
                          <Skeleton
                            className="h-7 w-28 rounded-[9px]"
                            key={id}
                          />
                        ))
                      : parts.flatMap((part) =>
                          part.item.kind === "writeup" ||
                          part.sending?.on === false ? (
                            []
                          ) : (
                            <AttachedItemPreview
                              className={CHIP_PRESSABLE}
                              icon={<PartIcon kind={part.item.kind} />}
                              key={part.item.id}
                              label={chipLabel(part)}
                              onClick={() => {
                                setViewing(part.item.id);
                              }}
                              {...(part.sending && {
                                onRemove: () => {
                                  part.sending?.set(false);
                                },
                              })}
                              tooltip={part.line}
                            />
                          ),
                        )}
                  </>
                }
                images={images}
                onAddCaptures={
                  isDeveloperMode
                    ? () => {
                        setPickingCaptures(true);
                      }
                    : undefined
                }
                onAddImages={() => {
                  pickerRef.current?.click();
                }}
                onScreenshot={() => {
                  void takeScreenshot();
                }}
                problems={imageProblems}
                removed={parts.flatMap((part): RemovedPart[] =>
                  part.sending?.on === false
                    ? [
                        {
                          icon: <PartIcon kind={part.item.kind} />,
                          id: part.item.id,
                          label: chipLabel(part),
                          onAdd: () => {
                            part.sending?.set(true);
                          },
                        },
                      ]
                    : [],
                )}
                status={
                  isDictating(noteDictation.phase) ? (
                    <DictationReadout dictation={noteDictation} />
                  ) : undefined
                }
                trailing={
                  canDictate || isDictating(noteDictation.phase) ? (
                    <DictationControls
                      className="ml-auto"
                      dictation={noteDictation}
                      size="sm"
                    />
                  ) : undefined
                }
              >
                <Textarea
                  aria-label="Your note"
                  autoFocus
                  className="min-h-24 scroll-py-[min(1.5rem,25%)] px-3.5 bg-none scroll-fade-y shadow-none focus-visible:outline-0 focus-visible:[outline-style:none] dark:border-0 dark:bg-transparent short:min-h-12"
                  maxLength={NOTE_MAX_LENGTH}
                  onChange={(event) => {
                    setNote(event.target.value);
                  }}
                  // Return starts a line; the command key with it sends.
                  onKeyDown={(event) => {
                    if (takeSendKey(event) && canSend) {
                      send();
                    }
                  }}
                  placeholder={
                    draft.writeups.length > 0
                      ? "Add a note (optional)"
                      : (TAGS.find((each) => each.tag === tag)?.placeholder ??
                        "What happened, and what did you expect?")
                  }
                  ref={noteRef}
                  value={note}
                />
              </NoteWithAttachments>
            </div>
            <input
              accept={FEEDBACK_IMAGE_TYPES.join(",")}
              className="hidden"
              multiple
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                void addImages(files);
              }}
              ref={pickerRef}
              type="file"
            />
            {pickingCaptures && (
              <CapturePicker
                onClose={() => {
                  setPickingCaptures(false);
                }}
                onPick={(captures) => {
                  void addCaptures(captures);
                }}
                room={MAX_FEEDBACK_IMAGES - images.length}
              />
            )}
          </DialogBody>

          <div className="flex shrink-0 items-center gap-2 px-6 pt-4 pb-5 short:pt-3 short:pb-4">
            <div className="min-w-0 flex-1">
              {problem ? (
                <p className="flex items-start gap-1.5 text-xs text-destructive">
                  <WarningCircleIcon className="mt-px size-3.5 shrink-0" />
                  {problem}
                </p>
              ) : (
                replyAddress && (
                  <span className="relative block max-w-80">
                    <Input
                      aria-label="Reply to"
                      autoComplete="email"
                      className="pr-8 placeholder:text-muted-foreground/60"
                      onChange={(event) => {
                        update({ replyTo: event.target.value });
                      }}
                      placeholder="Email for a reply (optional)"
                      type="email"
                      value={replyTo}
                    />
                    {replyTo && (
                      <button
                        aria-label="Clear"
                        className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => {
                          update({ replyTo: "" });
                        }}
                        type="button"
                      >
                        <XIcon className="size-3" />
                      </button>
                    )}
                  </span>
                )
              )}
            </div>
            {sendButton}
          </div>
        </>
      )}
    </DialogContent>
  );
}

/**
 * Said over the form when feedback about another chat was asked for while
 * this draft waited: what that chat brought goes with feedback about it, so
 * the person keeps writing this one or starts that one.
 */
function OfferedElsewhere({
  onKeep,
  onStartNew,
}: {
  onKeep: () => void;
  onStartNew: () => void;
}) {
  return (
    <div className="mx-6 mb-4 flex shrink-0 flex-col gap-2.5 rounded-xl bg-muted px-4 py-3">
      <p className="text-sm">
        You have unsent feedback about another chat. Starting new feedback will
        discard it.
      </p>
      <div className="flex gap-2">
        <Button onClick={onKeep} size="sm" variant="outline">
          Keep writing
        </Button>
        <Button onClick={onStartNew} size="sm" variant="outline">
          Start new
        </Button>
      </div>
    </div>
  );
}

/** One of the buttons in the dialog's corner: Minimize, or the cross that discards. */
function HeadButton({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <ToolbarTooltip label={label}>
      <Button
        aria-label={label}
        className="size-7"
        onClick={onClick}
        size="icon-sm"
        variant="ghost-muted"
      >
        {children}
      </Button>
    </ToolbarTooltip>
  );
}

/**
 * A write-up over the box: its mark and name by the tag picked, its title,
 * and the start of its text. Pressed anywhere, it opens the whole of it; it
 * always goes, so it has no x.
 */
function WriteupCard({
  onOpen,
  tag,
  text,
  title,
}: {
  onOpen: () => void;
  tag: FeedbackTag | undefined;
  /** The file it goes as: its heading, then its text. */
  text: string;
  title: string;
}) {
  const { icon: Mark, label } = writeupHeading(tag);
  const body = writeupPreview(text.replace(/^#[^\n]*\n+/, ""));
  return (
    <button
      // The muted surface a step deeper under the pointer.
      className="group flex shrink-0 cursor-pointer flex-col rounded-xl bg-muted bg-linear-to-b px-3.5 pt-2.25 pb-2.5 text-left outline-none hover:from-foreground/4 hover:to-foreground/4 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onOpen}
      type="button"
    >
      <span className="flex w-full items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Mark className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
        <span className="ml-auto shrink-0 text-foreground/80 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
          Show all
        </span>
      </span>
      <span className="mt-0.5 block w-full truncate text-[13px] leading-[18px] font-medium">
        {title}
      </span>
      {body && (
        // A short window keeps the one line.
        <span className="mt-px line-clamp-2 text-[13px] leading-[17px] text-muted-foreground short:line-clamp-1">
          {body}
        </span>
      )}
    </button>
  );
}

/**
 * An image as a chip: its own picture as the mark and its file name, or
 * Screenshot for a screenshot of the app, pressed to see it whole. In
 * developer mode a capture's tooltip names the build that took it, and its
 * edge is amber when that isn't the one sending.
 */
function ImageChip({
  build,
  image,
  onOpen,
  onRemove,
}: {
  build?: CaptureBuild;
  image: AttachedImage;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const meta = image.capture?.meta;
  const other = build && meta && !isSameBuild(meta.build, build);
  return (
    <AttachedItemPreview
      className={cn(CHIP_PRESSABLE, other && "ring-warning-500")}
      extension={!image.screenshot}
      icon={<img alt="" className="size-4 object-cover" src={image.src} />}
      label={imageName(image)}
      onClick={onOpen}
      onRemove={onRemove}
      tooltip={build && meta ? buildDescription(meta.build) : undefined}
    />
  );
}

function imageName(image: AttachedImage) {
  return image.screenshot ? "Screenshot" : image.name;
}

/** An attached image whole, on a page of its own. */
function ImageReview({
  image,
  onBack,
}: {
  image: AttachedImage;
  onBack: () => void;
}) {
  return (
    <>
      <ReviewHead onBack={onBack} title={imageName(image)} />
      <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/40 p-4">
        <img
          alt={imageName(image)}
          className="max-h-full max-w-full object-contain"
          src={image.src}
        />
      </div>
      <ReviewFoot onDone={onBack} />
    </>
  );
}

/** A review page's head: Back and its name, and `children` at its right. */
function ReviewHead({
  children,
  description,
  onBack,
  title,
}: {
  children?: ReactNode;
  description?: string;
  onBack: () => void;
  title: string;
}) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-3 px-4">
      <Button aria-label="Back" onClick={onBack} size="icon-sm" variant="ghost">
        <ArrowLeftIcon />
      </Button>
      <DialogTitle className="min-w-0 flex-1 truncate text-[15px]">
        {title}
      </DialogTitle>
      {description && (
        <DialogDescription className="sr-only">{description}</DialogDescription>
      )}
      {children}
    </div>
  );
}

function ReviewFoot({ onDone }: { onDone: () => void }) {
  return (
    <div className="flex h-14 shrink-0 items-center justify-end gap-3 border-t border-border px-5">
      <Button onClick={onDone} variant="outline">
        Done
      </Button>
    </div>
  );
}

/**
 * The review page: one part as it will be sent, under its own name. A part
 * sent as records (the chat, what the person did) reads a row per record, or
 * Raw, its files exactly as they go.
 */
function Review({
  onBack,
  part,
  readAt,
}: {
  onBack: () => void;
  part: Part;
  /** When what goes was read, which what the person did is read back from. */
  readAt: number;
}) {
  const [raw, setRaw] = useState(false);
  const hasRecords = part.item.kind === "chat" || part.item.kind === "actions";
  return (
    <>
      <ReviewHead description={part.line} onBack={onBack} title={part.title}>
        {hasRecords && (
          <Tabs
            onValueChange={(value) => {
              setRaw(value === "raw");
            }}
            value={raw ? "raw" : "records"}
          >
            {/* A well sunk into the page, and the side picked a lighter key on it with the same gap all round. */}
            <TabsList className="h-8 gap-0 rounded-[10px] bg-foreground/7 p-[3px] before:rounded-[7px] before:bg-background before:shadow-[0_1px_2px_rgb(0_0_0/0.1)] dark:bg-black/40 dark:before:bg-foreground/11 dark:before:shadow-none">
              <TabsTrigger
                className="h-full min-w-16 rounded-[7px] border-0 px-3 py-0 text-xs"
                value="records"
              >
                Records
              </TabsTrigger>
              <TabsTrigger
                className="h-full min-w-16 rounded-[7px] border-0 px-3 py-0 text-xs"
                value="raw"
              >
                Raw
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </ReviewHead>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-3 py-2">
        {hasRecords && raw ? (
          <RawFiles item={part.item} />
        ) : part.item.kind === "chat" ? (
          <ChatReview item={part.item} />
        ) : part.item.kind === "actions" ? (
          <ActionsReview item={part.item} readAt={readAt} />
        ) : part.item.kind === "diagnostics" ? (
          <DiagnosticsReview item={part.item} />
        ) : (
          <p className="px-3 py-2 text-sm whitespace-pre-wrap">
            {part.item.files[0]?.content}
          </p>
        )}
      </div>
      <ReviewFoot onDone={onBack} />
    </>
  );
}

/** A part's files exactly as they are sent, each under its name when there are more than one. */
function RawFiles({ item }: { item: FeedbackItem }) {
  return (
    <div className="flex flex-col gap-3 py-1">
      {item.files.map((file) => (
        <div key={file.path}>
          {item.files.length > 1 && (
            <p className="truncate px-1 pb-1.5 text-xs text-muted-foreground">
              {file.label ?? shownName(file.path)}
            </p>
          )}
          <pre className="rounded-lg bg-muted/60 px-4 py-3 font-mono text-[11px] leading-[17px] break-all whitespace-pre-wrap text-foreground/90 select-text">
            {file.content}
          </pre>
        </div>
      ))}
    </div>
  );
}

/** What the person did, read back from the lines feedback sends, as Activity's rows; a line that will not read is left out. */
function sentActions(content: string): ShownAction[] {
  return content.split("\n").flatMap((line) => {
    if (!line.trim()) {
      return [];
    }
    try {
      const parsed = ActionSchema.safeParse(JSON.parse(line));
      return parsed.success && parsed.data.kind !== "capped"
        ? [parsed.data]
        : [];
    } catch {
      return [];
    }
  });
}

/**
 * What the person did in the app as it will be sent, oldest first, one
 * line each the way Activity lists them, with its names and places
 * already taken out.
 */
function ActionsReview({
  item,
  readAt,
}: {
  item: FeedbackItem;
  readAt: number;
}) {
  const words = useHistoryWords();
  const iconsByName = useIconsByName();
  const actions = sentActions(item.files[0]?.content ?? "");
  return (
    <div className="flex flex-col pb-1">
      <p className="px-3 pt-2.5 pb-3.5 text-xs leading-4 text-muted-foreground">
        {`From ${timeOfDay(readAt - FEEDBACK_ACTIONS_MS)} to ${timeOfDay(readAt)}, exactly as the ${APP_NAME} team will see it.`}
      </p>
      {actions.length > 0 && (
        <div className={REVIEW_LINED}>
          {actions.map((action, index) => {
            const text = actionText(action, words);
            return (
              <div
                className={cn(REVIEW_ROW, "rounded-none px-0 select-text")}
                key={index}
              >
                <span className="grid size-5 shrink-0 place-items-center">
                  <ActionIcon
                    action={action}
                    iconsByName={iconsByName}
                    size="md"
                  />
                </span>
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="min-w-0 truncate">{text.title}</span>
                  {/* A page sent without its title is named by its site, which is its context too. */}
                  {text.context && text.context !== text.title && (
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {text.context}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {timeOfDay(Date.parse(action.at))}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ChatReview({ item }: { item: FeedbackItem }) {
  const groups = chatGroups(item.files);
  return (
    <div className="flex flex-col gap-2 pb-1">
      {groups.map((group) => (
        <Group group={group} key={group.title} />
      ))}
    </div>
  );
}

/** A session or the chat's settings under its name, which opens and closes it. */
function Group({ group }: { group: RecordGroup }) {
  const [open, setOpen] = useState(group.open);
  return (
    <div>
      <button
        aria-expanded={open}
        className={cn(
          REVIEW_HEADING,
          "flex w-full min-w-0 items-center gap-2 rounded-md text-left hover:text-foreground",
        )}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="min-w-0 truncate">{group.title}</span>
        <TurningCaret
          className="size-3 shrink-0 text-muted-foreground/70"
          isOpen={open}
        />
      </button>
      <Fold isOpen={open}>
        <div className={REVIEW_LINED}>
          {group.items.map((item, index) => (
            <Item item={item} key={index} />
          ))}
        </div>
      </Fold>
    </div>
  );
}

function Item({ item }: { item: GroupItem }) {
  return "row" in item ? (
    <RecordLine row={item.row} />
  ) : (
    <StepsLine steps={item.steps} />
  );
}

/** The steps between two things said, as one line that opens onto each of them. */
function StepsLine({ steps }: { steps: readonly RecordRow[] }) {
  const [open, setOpen] = useState(false);
  const failed = steps.filter((step) => step.failed).length;
  return (
    <div>
      <button
        aria-expanded={open}
        className={cn(REVIEW_LINED_ROW, "text-muted-foreground")}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="w-20 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {steps.length === 1 ? "1 step" : `${steps.length} steps`}
          {failed > 0 && (
            <span className="text-destructive">
              {" "}
              · {failed === 1 ? "1 failed" : `${failed} failed`}
            </span>
          )}
        </span>
        <TurningCaret
          className="size-3 shrink-0 text-muted-foreground/70"
          isOpen={open}
        />
      </button>
      <Fold isOpen={open}>
        <div className="flex flex-col divide-y divide-border/70 border-t border-border/70">
          {steps.map((step, index) => (
            <RecordLine key={index} row={step} />
          ))}
        </div>
      </Fold>
    </div>
  );
}

/** One record: its label and its first line, opening onto its fields. */
function RecordLine({ row }: { row: RecordRow }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        aria-expanded={open}
        className={REVIEW_LINED_ROW}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span
          className={cn(
            "w-20 shrink-0 truncate",
            row.failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {row.label}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            row.mono && "font-mono text-xs",
            row.failed && "text-destructive",
          )}
        >
          {row.text}
        </span>
        <TurningCaret
          className="size-3 shrink-0 text-muted-foreground/70"
          isOpen={open}
        />
      </button>
      <Fold isOpen={open}>
        {/* Under the record's words, clear of its label. */}
        <FieldList className="pl-23" fields={row.fields} />
      </Fold>
    </div>
  );
}

function Redacted() {
  return (
    <span className="rounded bg-muted px-1.5 font-sans text-[11px] leading-[18px] text-muted-foreground">
      Redacted
    </span>
  );
}

/** A record's fields by name, with what goes for each. */
function FieldList({
  className,
  fields,
}: {
  className?: string;
  fields: readonly RecordField[];
}) {
  return (
    <div className={cn("flex flex-col pt-0.5 pb-3 select-text", className)}>
      {fields.length === 0 && (
        <p className="text-xs text-muted-foreground">Nothing else.</p>
      )}
      {fields.map((field) => (
        <div className="flex gap-3 py-0.5 text-xs leading-5" key={field.name}>
          <span
            className="w-36 shrink-0 truncate text-muted-foreground"
            title={field.name}
          >
            {field.name}
          </span>
          <span className="min-w-0 flex-1 font-mono break-words whitespace-pre-wrap">
            {field.redacted && !field.value ? (
              <Redacted />
            ) : (
              field.value.split(REDACTION).map((piece, index) => (
                <Fragment key={index}>
                  {index > 0 && <Redacted />}
                  {piece}
                </Fragment>
              ))
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The time of day an error last happened, in the person's own clock. */
function timeOfDay(at: number) {
  return new Date(at).toLocaleTimeString(displayLocale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function errorLine(event: ExceptionEvent) {
  const [first] = event.exceptions;
  return first ? `${first.type}: ${first.value}` : event.fingerprint;
}

function DiagnosticsReview({ item }: { item: FeedbackItem }) {
  const about = item.files.find((file) => file.path.endsWith(".json"));
  const log = item.files.find((file) => file.path.endsWith(".log"));
  const events = item.events ?? [];
  return (
    <div className="flex flex-col pb-1">
      {about && (
        <Section title={about.label ?? "About"}>
          {aboutFields(about.content).map((field) => (
            <div
              className={cn(REVIEW_ROW, "rounded-none px-0 select-text")}
              key={field.name}
            >
              <span className="shrink-0">{field.name}</span>
              <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">
                {field.value}
              </span>
            </div>
          ))}
        </Section>
      )}
      {events.length > 0 && (
        <Section title="Recent errors">
          {events.map((event) => (
            <ErrorLine event={event} key={event.id} />
          ))}
        </Section>
      )}
      {log && (
        <Section title={log.label ?? "App log"}>
          <LogLine content={log.content} />
        </Section>
      )}
    </div>
  );
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="flex flex-col">
      {/* Set as the Recent activity page's opening line is. */}
      <h3 className="px-3 pt-2.5 pb-3.5 text-xs leading-4 font-normal text-muted-foreground">
        {title}
      </h3>
      {/* Hairlines from the first word to the last, under the heading too. */}
      <div className={REVIEW_LINED}>{children}</div>
    </section>
  );
}

function ErrorLine({ event }: { event: ExceptionEvent }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        aria-expanded={open}
        className={REVIEW_LINED_ROW}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">{errorLine(event)}</span>
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {timeOfDay(event.lastAt)}
        </span>
        <TurningCaret
          className="size-3 shrink-0 text-muted-foreground/70"
          isOpen={open}
        />
      </button>
      <Fold isOpen={open}>
        <FieldList fields={eventFields(event)} />
      </Fold>
    </div>
  );
}

function LogLine({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  const lines = content.split("\n").filter(Boolean).length;
  return (
    <div>
      <button
        aria-expanded={open}
        className={REVIEW_LINED_ROW}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">
          The last {lines.toLocaleString(displayLocale)} lines
        </span>
        <TurningCaret
          className="size-3 shrink-0 text-muted-foreground/70"
          isOpen={open}
        />
      </button>
      <Fold isOpen={open}>
        <pre
          className={cn(
            REVIEW_INSET,
            "mx-0 mt-0 max-h-72 overflow-auto scroll-fade-y font-mono text-[11px] leading-[17px] whitespace-pre-wrap select-text",
          )}
        >
          {content}
        </pre>
      </Fold>
    </div>
  );
}

/**
 * What the window shows now: the tab group on screen, or a screen that is a
 * route of its own by its kind. None outside an app window.
 */
function onScreenNow(store: ReturnType<typeof useStore>): OnScreen | undefined {
  const group = store.get(groupOnScreenAtom);
  if (group !== undefined) {
    return onScreenOf(store.get(windowTabsAtom), group);
  }
  const tabs = store.get(appTabsAtom);
  const selected = tabs.tabs.find((tab) => tab.id === tabs.selectedId);
  return selected
    ? { sides: [screenKindOf(matchScreen(selected.pathname))] }
    : undefined;
}
