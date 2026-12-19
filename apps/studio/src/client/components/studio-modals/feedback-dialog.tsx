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
  forgetUnsentFeedback,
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
import { Switch } from "@/client/components/ui/switch";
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
  ReportInputSchema,
} from "@/shared/problem-reports";
import { Input } from "@/client/components/ui/input";
import { type Capture, captureUrl } from "@/shared/captures";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { APP_NAME } from "@instrument-org/shared";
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

import { CapturePicker, NoteWithAttachments } from "./feedback-attachments";
import { type ExceptionEvent } from "@instrument-org/shared/exceptions";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { MinusIcon } from "@phosphor-icons/react/Minus";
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
const REVIEW_HEIGHT = "40rem";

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
  { label: "Other", tag: "other" },
];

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

/** A part of what goes, as the dialog lists it and its review page shows it. */
type Part = {
  item: FeedbackItem;
  line: string;
  /** Whether it goes, for the one part the person may leave out. */
  sending?: { on: boolean; set: (on: boolean) => void };
  title: string;
};

/** What goes with the note, a part each, in the order the dialog lists them. */
function partsOf({
  described,
  sendActions,
  sendChat,
  writeups,
  yourComputer,
}: {
  described: FeedbackDescription | undefined;
  sendActions: NonNullable<Part["sending"]>;
  sendChat: NonNullable<Part["sending"]>;
  writeups: readonly FeedbackWriteup[];
  yourComputer: string;
}): Part[] {
  const chat = described?.chat;
  return [
    ...writeups.map((writeup, index) => ({
      item: writeupItem(writeup, index),
      line: writeup.title,
      title: `${APP_NAME}’s write-up`,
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
            title: "Your activity",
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

/**
 * Feedback: the person's note and the images they attach, then what goes
 * with them, a row each (the agent's write-up, the chat when there is one,
 * what the person did in the app, and the diagnostics). View turns the
 * dialog into a page that shows each as it will be sent, a row per record.
 * Everything listed goes, except a chat the person switches off, since feedback sent while a
 * chat is open is not always about it, and what the person did in the app,
 * which goes only when they switch it on.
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
  };
  const noteDictation = useDictatedText({
    maxLength: NOTE_MAX_LENGTH,
    onChange: setNote,
    surface: "report",
    value: note,
  });
  const canDictate = useCanDictate();
  const [viewing, setViewing] = useState<string | null>(null);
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
    writeups: draft.writeups,
    yourComputer,
  });
  const reviewed = parts.find((part) => part.item.id === viewing);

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
        writeups: draft.writeups,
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
        trimmed.split("\n")[0]?.slice(0, 300) ||
        draft.writeups[0]?.title ||
        (chatId ? "Feedback about a chat" : "Feedback"),
    };
    const sending = { ...draft, finished: true };
    setDraft(sending);
    keepUnsentFeedback(draft);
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
  }, reviewed !== undefined);

  const replyAddress = useQuery(
    rpcClient.problems.replyAddress.queryOptions({ input: { chatId } }),
  ).data;
  const replyTo = draft.replyTo ?? replyAddress?.address ?? "";

  const problem = described.error
    ? `Couldn’t gather what goes with your feedback: ${described.error.message}`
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
      className="flex flex-col gap-0 p-0"
      edits={isFeedbackWaiting(draft) ? "kept" : undefined}
      maxHeight={REVIEW_HEIGHT}
      maxWidth={DIALOG_WIDTH}
      onDragOver={(event) => {
        if (reviewed) {
          return;
        }
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (reviewed) {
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
        if (reviewed) {
          event.preventDefault();
          setViewing(null);
        }
      }}
      onExitComplete={onExitComplete}
      onPaste={(event) => {
        if (reviewed) {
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
      showCloseButton={false}
      style={reviewed ? { height: REVIEW_HEIGHT } : undefined}
    >
      {reviewed ? (
        <Review
          onBack={() => {
            setViewing(null);
          }}
          part={reviewed}
          readAt={described.dataUpdatedAt}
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
          <div className="flex shrink-0 flex-col gap-2 px-6 pt-6 pb-5 short:gap-1 short:pt-5 short:pb-3">
            {/* Only the title shares a line with the corner buttons; the description runs under them. */}
            <DialogTitle className="pr-14">Send feedback</DialogTitle>
            <DialogDescription>
              Only the {APP_NAME} team will see what you send.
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

          <DialogBody className="mx-0 flex flex-col gap-5 short:gap-3">
            <div className="flex shrink-0 flex-col gap-2">
              <p className="text-[13px] font-medium text-muted-foreground">
                What’s it about?
              </p>
              <div className="flex flex-wrap gap-2">
                {TAGS.map((each) => (
                  <button
                    aria-pressed={tag === each.tag}
                    className={cn(
                      "inline-flex h-7 items-center rounded-full px-3 text-xs font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      tag === each.tag
                        ? "bg-brand-600 text-white"
                        : "border border-border bg-card text-foreground/80 hover:bg-accent",
                    )}
                    key={each.tag}
                    onClick={() => {
                      update({ tag: tag === each.tag ? undefined : each.tag });
                    }}
                    type="button"
                  >
                    {each.label}
                  </button>
                ))}
              </div>
            </div>

            <NoteWithAttachments
              build={isDeveloperMode ? build : undefined}
              canAdd={images.length < MAX_FEEDBACK_IMAGES}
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
              onRemove={(id) => {
                const removed = images.find((image) => image.id === id);
                const rest = images.filter((image) => image.id !== id);
                update({ images: rest });
                setImageProblems([]);
                // The chat a capture brought leaves with the last capture taken in it.
                if (
                  captureChat &&
                  removed?.capture?.meta?.chatId === captureChat &&
                  !rest.some(
                    (image) => image.capture?.meta?.chatId === captureChat,
                  )
                ) {
                  update({ captureChat: undefined });
                }
              }}
              problems={imageProblems}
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
                className="min-h-24 bg-none shadow-none focus-visible:outline-0 focus-visible:[outline-style:none] dark:border-0 dark:bg-transparent short:min-h-12"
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
                    ? "Anything to add? You can also send it as it is."
                    : (TAGS.find((each) => each.tag === tag)?.placeholder ??
                      "What happened, and what did you expect?")
                }
                value={note}
              />
            </NoteWithAttachments>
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

            <div className="flex shrink-0 flex-col gap-2">
              <p className="text-[13px] font-medium text-muted-foreground">
                Sent with your note
              </p>
              <div className="divide-y divide-border rounded-xl border border-border">
                {described.isPending
                  ? (chatId ? ["chat", "diagnostics"] : ["diagnostics"]).map(
                      (id) => <PartRowLoading key={id} />,
                    )
                  : parts.map((part) => (
                      <PartRow
                        key={part.item.id}
                        onView={() => {
                          setViewing(part.item.id);
                        }}
                        part={part}
                      />
                    ))}
              </div>
            </div>
          </DialogBody>

          <div className="flex shrink-0 items-center gap-2 px-6 pt-5 pb-6 short:pt-3 short:pb-4">
            <div className="min-w-0 flex-1">
              {problem ? (
                <p className="flex items-start gap-1.5 text-xs text-destructive">
                  <WarningCircleIcon className="mt-px size-3.5 shrink-0" />
                  {problem}
                </p>
              ) : (
                replyAddress && (
                  <label className="flex max-w-72 items-center gap-2 text-sm">
                    <span className="shrink-0 text-muted-foreground">
                      Reply to
                    </span>
                    <span className="relative min-w-0 flex-1">
                      <Input
                        autoComplete="email"
                        className="h-8 pr-7"
                        onChange={(event) => {
                          update({ replyTo: event.target.value });
                        }}
                        placeholder="Email (optional)"
                        type="email"
                        value={replyTo}
                      />
                      {replyTo && (
                        <button
                          aria-label="Clear"
                          className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => {
                            update({ replyTo: "" });
                          }}
                          type="button"
                        >
                          <XIcon className="size-3" />
                        </button>
                      )}
                    </span>
                  </label>
                )
              )}
            </div>
            <Button onClick={discard} variant="outline">
              Cancel
            </Button>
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
        You already started feedback about another chat. You can finish it
        first, or start new feedback about this one.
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

/** A part of what goes: its name, the line saying what it is, its switch when it has one, and View. */
function PartRow({ onView, part }: { onView: () => void; part: Part }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{part.title}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{part.line}</p>
      </div>
      {part.sending && (
        <Switch
          aria-label={`Send ${part.title.toLowerCase()}`}
          checked={part.sending.on}
          onCheckedChange={part.sending.set}
        />
      )}
      <Button
        aria-label={`View ${part.title}`}
        onClick={onView}
        size="sm"
        variant="outline"
      >
        View
      </Button>
    </div>
  );
}

function PartRowLoading() {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-3 w-64" />
      </div>
      <Button disabled size="sm" variant="outline">
        View
      </Button>
    </div>
  );
}

/** The review page: one part as it will be sent, under its own name. */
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
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        <Button
          aria-label="Back"
          onClick={onBack}
          size="icon-sm"
          variant="ghost"
        >
          <ArrowLeftIcon />
        </Button>
        <DialogTitle className="min-w-0 flex-1 truncate text-[15px]">
          {part.title}
        </DialogTitle>
        <DialogDescription className="sr-only">{part.line}</DialogDescription>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-3 py-2">
        {part.item.kind === "chat" ? (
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
      <div className="flex h-14 shrink-0 items-center gap-3 border-t border-border px-5">
        <div className="min-w-0 flex-1">
          {part.sending && (
            <label className="inline-flex items-center gap-2.5 text-sm">
              <Switch
                checked={part.sending.on}
                onCheckedChange={part.sending.set}
              />
              Send with your feedback
            </label>
          )}
        </div>
        <Button onClick={onBack} variant="outline">
          Done
        </Button>
      </div>
    </>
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
  const words = { trash: osConventions().trash };
  const actions = sentActions(item.files[0]?.content ?? "");
  return (
    <div className="flex flex-col">
      <p className="px-3 pt-1 pb-2 text-xs text-muted-foreground">
        {`From ${timeOfDay(readAt - FEEDBACK_ACTIONS_MS)} to ${timeOfDay(readAt)}, exactly as the ${APP_NAME} team will see it.`}
      </p>
      {actions.map((action, index) => {
        const text = actionText(action, words);
        return (
          <div
            className="flex h-7 items-center gap-2.5 rounded-md px-3 text-[13px] select-text"
            key={index}
          >
            <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
              {timeOfDay(Date.parse(action.at))}
            </span>
            <span className="grid size-4 shrink-0 place-items-center">
              <ActionIcon action={action} className="size-3.5" />
            </span>
            <span className="min-w-0 shrink truncate">{text.title}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {text.context}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ChatReview({ item }: { item: FeedbackItem }) {
  const groups = chatGroups(item.files);
  return (
    <div className="flex flex-col gap-1">
      {groups.map((group) => (
        <Group group={group} key={group.title} />
      ))}
    </div>
  );
}

/** A session or the chat's settings under its name, which opens and closes it. */
function Group({ group }: { group: RecordGroup }) {
  const [open, setOpen] = useState(group.open);
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <div>
      <button
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-3 pt-3 pb-1 text-left"
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="min-w-0 truncate text-[13px] font-medium">
          {group.title}
        </span>
        <Caret className="size-3 shrink-0 text-muted-foreground/70" />
      </button>
      {open && (
        <div className="divide-y divide-border/60">
          {group.items.map((item, index) => (
            <Item item={item} key={index} />
          ))}
        </div>
      )}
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
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <div>
      <button
        aria-expanded={open}
        className="flex h-8 w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-[13px] text-muted-foreground hover:bg-accent"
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
        <Caret className="size-3 shrink-0 text-muted-foreground/70" />
      </button>
      {open && (
        <div className="rounded-md bg-muted/40">
          {steps.map((step, index) => (
            <RecordLine key={index} row={step} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One record: its label and its first line, opening onto its fields. */
function RecordLine({ row }: { row: RecordRow }) {
  const [open, setOpen] = useState(false);
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <div>
      <button
        aria-expanded={open}
        className={cn(
          "flex h-8 w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-[13px] hover:bg-accent",
          open && "bg-accent",
        )}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span
          className={cn(
            "w-20 shrink-0 truncate text-xs",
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
        <Caret className="size-3 shrink-0 text-muted-foreground/70" />
      </button>
      {open && <FieldList fields={row.fields} />}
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
function FieldList({ fields }: { fields: readonly RecordField[] }) {
  return (
    <div className="mx-3 mb-1 rounded-b-md border-x border-b border-border bg-background px-3 py-2 select-text">
      {fields.length === 0 && (
        <p className="text-xs text-muted-foreground">Nothing else.</p>
      )}
      {fields.map((field) => (
        <div className="flex gap-3 py-0.5 text-xs" key={field.name}>
          <span className="w-28 shrink-0 break-words text-muted-foreground">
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
  return new Date(at).toLocaleTimeString([], {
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
    <div className="flex flex-col gap-5 px-3 py-2">
      {about && (
        <Section title={about.label ?? "About"}>
          <div className="divide-y divide-border rounded-xl border border-border">
            {aboutFields(about.content).map((field) => (
              <div
                className="flex justify-between gap-4 px-4 py-2 text-sm"
                key={field.name}
              >
                <span className="text-muted-foreground">{field.name}</span>
                <span className="min-w-0 truncate">{field.value}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
      {events.length > 0 && (
        <Section title="Recent errors">
          <div className="divide-y divide-border rounded-xl border border-border">
            {events.map((event) => (
              <ErrorLine event={event} key={event.id} />
            ))}
          </div>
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
    <section className="flex flex-col gap-2">
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function ErrorLine({ event }: { event: ExceptionEvent }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        aria-expanded={open}
        className="flex w-full min-w-0 gap-3 px-4 py-2 text-left text-[13px] hover:bg-accent/60"
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="w-16 shrink-0 text-muted-foreground tabular-nums">
          {timeOfDay(event.lastAt)}
        </span>
        <span className="min-w-0 flex-1 truncate">{errorLine(event)}</span>
      </button>
      {open && <FieldList fields={eventFields(event)} />}
    </div>
  );
}

function LogLine({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  const lines = content.split("\n").filter(Boolean).length;
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <div className="rounded-xl border border-border">
      <button
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm hover:bg-accent/60"
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        <span className="flex-1">
          The last {lines.toLocaleString(displayLocale)} lines
        </span>
        <Caret className="size-3.5 text-muted-foreground" />
      </button>
      {open && (
        <div className="border-t border-border">
          <pre className="max-h-72 overflow-auto scroll-fade-y px-4 py-3 font-mono text-[11px] leading-[17px] whitespace-pre-wrap select-text">
            {content}
          </pre>
        </div>
      )}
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
