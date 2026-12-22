import { MacAppIcon } from "@/client/components/mac-app-icon";
import { PageFavicon } from "@/client/components/favicon";
import { rpcClient } from "@/client/rpc/client";
import { FolderRow } from "@/client/components/folder-row";
import { useICloudFolderName } from "@/client/components/window/computer-volumes";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { isInside, segmentsOf } from "@/shared/window/host-path";
import { tabNamed } from "@/shared/window/tab-model";
import { toast } from "@/client/lib/toast";
import {
  adminOutcome,
  type AdminOutcome,
  askTargetName,
  type ChatId,
  placeLine,
  type FileUpload,
  type SessionMessageDataPart,
  WAIT_CARD_WORDS,
} from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

import { useKeptPagePicture } from "@/client/components/transcript/use-page-picture";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { WindowContext } from "@/client/components/window/context";
import { useWindowTabs } from "@/client/components/window/window-tabs";
import { macAppPermission, privacyPaneForApp } from "@/client/lib/privacy-pane";
import { cn, currentOs, osConventions } from "@/client/lib/utils";
import { type Icon } from "@phosphor-icons/react";
import { ArrowBendUpRightIcon } from "@phosphor-icons/react/ArrowBendUpRight";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { FilesIcon } from "@phosphor-icons/react/Files";
import { MapPinIcon } from "@phosphor-icons/react/MapPin";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { ShieldSlashIcon } from "@phosphor-icons/react/ShieldSlash";
import { ShieldWarningIcon } from "@phosphor-icons/react/ShieldWarning";

import { ButtonRow } from "./button-row";
import { PrintAskCard } from "./print-ask-card";
import { RunAskCard } from "./run-ask-card";
import { BashCommandPreview } from "./message-part/bash-command-section";
import { ComposerDock } from "./composer-dock";
import { CopyButton } from "./copy-button";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Delayed } from "./ui/delayed";
import { Spinner } from "./ui/spinner";
import { withoutWww } from "@instrument-org/shared";

type Decision =
  | "allowed"
  | "always"
  | "declined"
  | "ran-by-hand"
  | "without-admin";

/**
 * The folder or app an ask is about, as a line names it (`askTargetName`),
 * with an app's iCloud folder named as the Finder names it: “Obsidian”.
 */
function useAskTargetName(
  kind: Parameters<typeof askTargetName>[0],
  target: string,
) {
  const iCloudName = useICloudFolderName(target);
  return kind === "folder" && iCloudName
    ? `“${iCloudName}”`
    : askTargetName(kind, target);
}

type Ask = Exclude<
  NonNullable<ReturnType<typeof useChatAsks>>[number],
  { kind: "pick" | "print" | "question" | "run" | "sign-in" }
>;
type PickAsk = Extract<
  NonNullable<ReturnType<typeof useChatAsks>>[number],
  { kind: "pick" }
>;
type PrintAsk = Extract<
  NonNullable<ReturnType<typeof useChatAsks>>[number],
  { kind: "print" }
>;
type RunAsk = Extract<
  NonNullable<ReturnType<typeof useChatAsks>>[number],
  { kind: "run" }
>;
/** A card the dock draws: a permission card, one asking the person to choose files, one to print, or one to run a command. */
type DockAsk = Ask | PickAsk | PrintAsk | RunAsk;

/**
 * What a card sends once the person chose files on it: the files, and the
 * card they were chosen on, as an ordinary message of theirs.
 */
export type PickedSend = {
  files: FileUpload.Input[];
  picked: SessionMessageDataPart.PickedFiles;
};

/** Everything the chat waits on the person for. */
function useChatAsks(chatId: ChatId) {
  return useQuery(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
}

/**
 * The chat's open permission, pick, print and run cards; its questions and
 * sign-ins are drawn apart, and a run card goes once its command runs, which
 * the chat's end shows.
 */
function useAsks(chatId: ChatId) {
  return useChatAsks(chatId)?.filter(
    (ask): ask is DockAsk =>
      ask.kind !== "question" &&
      ask.kind !== "sign-in" &&
      !(ask.kind === "run" && ask.running !== undefined),
  );
}

/** Whether this device can answer a card: one asking to choose files or to print only on its own computer. */
function answerableHere(ask: DockAsk): boolean {
  return ask.kind === "pick" || ask.kind === "print"
    ? ask.here
    : ask.answerable;
}

const onAnswerError = {
  onError: (error: Error) => {
    toast.error("Couldn’t send your answer", { cause: error });
  },
};

/**
 * What each folder of sign-ins the agent asks first about holds, by its path
 * in the home folder, as the workspace's passwords place lists them.
 */
const SIGN_IN_LINES: Record<string, string> = {
  ".aws": "This folder has the keys to your Amazon Web Services account.",
  ".azure": "This folder has your sign-in to Microsoft Azure.",
  ".config/gcloud": "This folder has your sign-in to Google Cloud.",
  ".config/gh": "This folder has your sign-in to GitHub.",
  ".config/op": "This folder has your sign-in to 1Password.",
  ".docker/config.json":
    "This file has your sign-ins to the places Docker gets images from.",
  ".git-credentials": "This file has the passwords git signs in with.",
  ".gnupg": "This folder has the keys you sign and encrypt things with.",
  ".kube": "This folder has the keys to your Kubernetes clusters.",
  ".netrc": "This file has passwords for websites and servers.",
  ".password-store": "This folder has your saved passwords.",
  ".ssh": "This folder has the keys you sign in to other computers with.",
};

/** What a folder of sign-ins holds, said plainly; undefined for any other folder. */
function signInLine(target: string): string | undefined {
  const home = window.api.homeDir;
  if (!isInside(target, home)) {
    return undefined;
  }
  const inHome = segmentsOf(target).slice(segmentsOf(home).length).join("/");
  return SIGN_IN_LINES[inHome];
}

/**
 * Every open ask, just above the composer and only there: a task's ask has no
 * call in the chat's transcript to draw under, and one place keeps several
 * from piling up. The oldest this device can answer is drawn whole, ahead of
 * any waiting on another computer, with the rest tucked under it, and
 * answering it brings up the next. It opens and folds away as a question
 * card does (`ComposerDock`).
 */
export function PermissionAsksFoot({
  chatId,
  sendMessage,
  sendPicked,
}: {
  chatId: ChatId;
  /** Sends words as the person's own message, as the reply box would. */
  sendMessage?: (prompt: string) => void;
  /** Sends files chosen on a card as the person's own message; settles once it is written. */
  sendPicked?: (send: PickedSend) => Promise<void>;
}) {
  // Sorting is stable, so each group stays oldest first.
  const asks = useAsks(chatId)?.toSorted(
    (a, b) => Number(answerableHere(b)) - Number(answerableHere(a)),
  );
  return (
    <ComposerDock first={asks?.[0]}>
      {(first, isLeaving) => {
        // The last card, held as it folds away, is the whole stack.
        const stack = isLeaving || !asks ? [first] : asks;
        const waiting = stack.length - 1;
        return (
          <div
            className={cn(
              "@container/asks relative mb-2",
              waiting > 0 && "pb-2",
            )}
          >
            {waiting > 1 ? (
              <div className="absolute inset-x-6 bottom-0 h-6 rounded-b-2xl border border-border bg-card/70" />
            ) : null}
            {waiting > 0 ? (
              <div className="absolute inset-x-3 bottom-1 h-6 rounded-b-2xl border border-border bg-card shadow-xs" />
            ) : null}
            {first.kind === "print" ? (
              <PrintAskCard
                ask={first}
                chatId={chatId}
                key={first.id}
                stackControls={
                  stack.length > 1 ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {`1 of ${stack.length}`}
                    </span>
                  ) : null
                }
              />
            ) : first.kind === "run" ? (
              <RunAskCard
                ask={first}
                chatId={chatId}
                key={first.id}
                stackControls={
                  stack.length > 1 ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {`1 of ${stack.length}`}
                    </span>
                  ) : null
                }
              />
            ) : first.kind === "pick" ? (
              <PickAskCard
                ask={first}
                chatId={chatId}
                key={first.id}
                sendPicked={sendPicked}
                stack={stack}
              />
            ) : (
              <PermissionAskCard
                ask={first}
                chatId={chatId}
                key={first.id}
                sendMessage={sendMessage}
                sendPicked={sendPicked}
                stack={stack}
              />
            )}
          </div>
        );
      }}
    </ComposerDock>
  );
}

function PermissionAskCard({
  ask,
  chatId,
  sendMessage,
  sendPicked,
  stack,
}: {
  ask: Ask;
  chatId: ChatId;
  sendMessage: ((prompt: string) => void) | undefined;
  sendPicked: ((send: PickedSend) => Promise<void>) | undefined;
  /** Every open ask, this one first, for the count and the no to all. */
  stack: readonly DockAsk[];
}) {
  const answer = useMutation(
    rpcClient.workspace.permissions.answer.mutationOptions(onAnswerError),
  );
  const declineAll = useMutation(
    rpcClient.workspace.permissions.declineAll.mutationOptions(onAnswerError),
  );
  const dismiss = useMutation(
    rpcClient.workspace.permissions.dismiss.mutationOptions(onAnswerError),
  );
  const chooseFiles = useChooseFiles(sendPicked);
  const busy =
    answer.isPending ||
    declineAll.isPending ||
    dismiss.isPending ||
    chooseFiles.isPending;
  const isFolder = ask.kind === "folder";
  const refused = ask.status === "macos-refused";
  const asking = ask.status === "macos-asking";
  const isPrivate = ask.status === "macos-private";
  const blocked = ask.status === "windows-blocked";
  const name = useAskTargetName(ask.kind, ask.target);
  // What the agent said it needs this for, from the first to ask.
  const reason = ask.askers[0]?.reason;
  // A card waiting on macOS's own prompt settles once the person answers it,
  // whoever raised it: the look that waits on the answer runs from here too.
  const retry = useMutation(
    rpcClient.workspace.permissions.retry.mutationOptions(),
  );
  // The look runs on the computer the card belongs to, where the prompt is.
  const looks = asking && ask.here;
  const look = useEffectEvent(() => {
    if (looks) {
      retry.mutate({ askId: ask.id, id: chatId });
    }
  });
  useEffect(() => {
    // Once a card starts asking; the look waits as long as the prompt does.
    look();
  }, [looks, ask.id]);
  // Another computer's card, which this one can't answer: what it waits on
  // there, in place of the answers.
  const elsewhere = ask.answerable ? undefined : elsewhereLine(ask);
  const holds = isFolder ? signInLine(ask.target) : undefined;
  const pending = answer.isPending ? answer.variables : undefined;
  const choice = (decision: Decision) => ({
    disabled: false,
    held: busy,
    onClick: () => {
      answer.mutate({ askId: ask.id, decision, id: chatId });
    },
    pending: pending?.decision === decision && pending.home !== true,
  });
  // The box beside the answers: on a folder, app or location card it keeps either
  // answer for every chat, and on a card for one file directly in the home
  // folder it widens a yes to the whole home folder, for a person tired of
  // being asked file by file. Left off a folder of sign-ins, so nobody keeps
  // one open with a stray click.
  const [boxChecked, setBoxChecked] = useState(false);
  const box = holds
    ? undefined
    : ask.file
      ? "Allow the whole home folder"
      : ask.kind === "location"
        ? "Don’t ask again"
        : "Remember for every chat";
  const keep = box !== undefined && boxChecked;
  const allow = {
    disabled: false,
    held: busy,
    onClick: () => {
      answer.mutate({
        askId: ask.id,
        decision: keep && !ask.file ? "always" : "allowed",
        ...(keep && ask.file && { home: true }),
        id: chatId,
      });
    },
    pending: pending?.decision === "allowed" || pending?.decision === "always",
  };
  const decline = {
    disabled: false,
    held: busy,
    onClick: () => {
      answer.mutate({
        askId: ask.id,
        decision: "declined",
        id: chatId,
        ...(keep && !ask.file && { never: true }),
      });
    },
    pending: pending?.decision === "declined",
  };
  // Copies of a few files from the folder, which stays closed, sent to the
  // chat's own conversation, so only for its card.
  const offersFiles =
    isFolder &&
    !ask.file &&
    !ask.byTask &&
    ask.here &&
    chooseFiles.isAvailable &&
    !refused &&
    !blocked &&
    !asking &&
    !isPrivate;
  // What a card waiting on another computer offers in place of the answers,
  // since that computer may never come back to take one.
  const letGo = {
    disabled: false,
    held: busy,
    onClick: () => {
      dismiss.mutate({ askId: ask.id, id: chatId });
    },
    pending: dismiss.isPending,
  };

  const stackControls = (
    <StackControls
      busy={busy}
      onDeclineAll={() => {
        declineAll.mutate({ id: chatId });
      }}
      stack={stack}
    >
      Don’t allow any
    </StackControls>
  );

  if (ask.kind === "admin") {
    return (
      <AdminAskCard
        allow={choice("allowed")}
        ask={ask}
        decline={choice("declined")}
        ranByHand={choice("ran-by-hand")}
        sendMessage={sendMessage}
        stackControls={stackControls}
        withoutAdmin={choice("without-admin")}
      />
    );
  }

  if (ask.kind === "page") {
    return (
      <PageWaitCard
        ask={ask}
        chatId={chatId}
        dismiss={letGo}
        done={choice("allowed")}
        elsewhere={elsewhere}
        skip={choice("declined")}
      />
    );
  }

  return (
    <div
      className={cn(
        // Rises in the way a message arrives in the chat above it.
        "relative animate-in rounded-2xl border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none",
        refused || isPrivate || blocked
          ? "border-warning-300 dark:border-warning-700"
          : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium">{cardTitle(ask, name)}</p>
        {stackControls}
      </div>
      {elsewhere ? (
        <p className="mt-0.5 text-[13px] text-muted-foreground">{elsewhere}</p>
      ) : asking || isPrivate || blocked ? (
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {asking
            ? // oxlint-disable-next-line studio/no-os-words -- macOS alone asks this way
              "Choose Allow in the window your Mac opened."
            : blocked
              ? "Ransomware protection only lets programs it trusts change this folder."
              : "Only the app it belongs to can open it, so Instrument can’t read it."}
        </p>
      ) : reason || refused ? (
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {reason ??
            (ask.automation
              ? // oxlint-disable-next-line studio/no-os-words -- macOS alone refuses this way
                `Turn on ${name} under Instrument in System Settings › Privacy & Security › Automation.`
              : isFolder
                ? `Instrument needs access to ${name} to finish your task.`
                : `${macAppPermission(name).turnOn}.`)}
        </p>
      ) : null}
      {isFolder ? (
        <FolderRow
          // The folder is on the computer that asked.
          actions={ask.here}
          className="mt-2.5 rounded-xl bg-muted/50 px-3 py-2"
          {...(ask.file && {
            mark: <FileTypeIcon className="size-6" fileName={ask.target} />,
          })}
          end={
            offersFiles && !elsewhere ? (
              <Button
                aria-label={`Choose files from ${name}…`}
                className="text-muted-foreground"
                disabled={busy}
                onClick={() => {
                  chooseFiles.choose({
                    of: "files",
                    picked: { ask: ask.id, card: "folder", of: "files" },
                    startingAt: ask.target,
                    title: `Choose files from ${name}`,
                  });
                }}
                size="sm"
                variant="ghost"
              >
                Choose files…
              </Button>
            ) : undefined
          }
          path={ask.target}
        />
      ) : ask.kind === "location" ? (
        <LocationPlaceRow here={ask.here} />
      ) : (
        <div className="mt-2.5 flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
          <span className="grid size-8 shrink-0 place-items-center">
            <MacAppIcon app={ask.target} />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm">{ask.target}</span>
        </div>
      )}
      {holds ? (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] text-warning-700 dark:text-warning-300">
          <ShieldWarningIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{holds}</span>
        </p>
      ) : null}
      {ask.failed && !ask.answered ? (
        <p
          className="mt-2 flex items-start gap-1.5 text-[13px] text-warning-700 dark:text-warning-300"
          title={ask.failed.message}
        >
          <ShieldWarningIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{`Error applying your answer on ${ask.computer}. Please try again.`}</span>
        </p>
      ) : null}
      {ask.away && !ask.answered ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          {`${ask.here ? "This computer" : ask.computer} wasn’t available when you answered on ${ask.away.by}. Please answer again.`}
        </p>
      ) : null}
      {!ask.here && ask.answerable ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          {`Your answer goes to ${ask.computer}, which asked for this.`}
        </p>
      ) : null}
      {elsewhere ? (
        <div className="mt-3 flex justify-end">
          <AnswerButton
            {...letGo}
            className="text-muted-foreground"
            variant="ghost"
          >
            Dismiss
          </AnswerButton>
        </div>
      ) : (
        <ButtonRow className="mt-3">
          {refused ? (
            <MacFixes ask={ask} busy={busy} chatId={chatId} />
          ) : blocked ? (
            <WindowsFixes ask={ask} busy={busy} chatId={chatId} />
          ) : asking || isPrivate ? null : (
            <AnswerButton {...allow}>Allow</AnswerButton>
          )}
          <AnswerButton
            {...decline}
            className={cn(
              "text-muted-foreground",
              (refused || blocked || asking || isPrivate) && "ml-auto",
            )}
            variant="ghost"
          >
            {isPrivate ? "OK" : "Don’t allow"}
          </AnswerButton>
          {box && !(refused || blocked || asking || isPrivate) ? (
            <span className="ml-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[13px]">
              {ask.otherChatsAllowed ? (
                <span className="whitespace-nowrap text-muted-foreground">
                  {`Allowed in ${ask.otherChatsAllowed} other ${ask.otherChatsAllowed === 1 ? "chat" : "chats"}`}
                </span>
              ) : null}
              <label className="flex items-center gap-2 whitespace-nowrap">
                <Checkbox
                  checked={boxChecked}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setBoxChecked(checked === true);
                  }}
                />
                {box}
              </label>
            </span>
          ) : null}
        </ButtonRow>
      )}
    </div>
  );
}

/**
 * The place a location card would share, as the lookup on this computer
 * found it, so the person sees what the agent gets before saying yes. Read
 * here rather than from the ask, which keeps it out of the chat's records
 * until they allow it; on another computer, which can't answer the card,
 * the place stays unsaid.
 */
function LocationPlaceRow({ here }: { here: boolean }) {
  const { data: found, isPending } = useQuery({
    ...rpcClient.approximateLocation.get.queryOptions(),
    enabled: here,
  });
  const place = placeLine(found ?? undefined);
  return (
    <div className="mt-2.5 flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
      <span className="grid size-8 shrink-0 place-items-center text-muted-foreground">
        <MapPinIcon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {here && !isPending ? (
          <span className="truncate text-sm">
            {place ? `Near ${place}` : "Couldn’t find a location"}
          </span>
        ) : null}
        <span className="text-[13px] text-muted-foreground">
          Estimated from your internet address. Nothing is saved on Instrument’s
          servers.
        </span>
      </span>
    </div>
  );
}

/**
 * The count, and a no to every card, when more than the one shown is up. In
 * words, since it answers every card in the stack.
 */
function StackControls({
  busy,
  children,
  onDeclineAll,
  stack,
}: {
  busy: boolean;
  children: string;
  onDeclineAll: () => void;
  stack: readonly DockAsk[];
}) {
  if (stack.length < 2) {
    return null;
  }
  return (
    <div className="-mt-1 -mr-1 flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      {`1 of ${stack.length}`}
      <Button
        className="-my-1.5"
        disabled={busy}
        onClick={onDeclineAll}
        size="sm"
        variant="ghost-muted"
      >
        {children}
      </Button>
    </div>
  );
}

/**
 * Opens the system's open panel or the Photos picker for a card, and sends
 * what the person chose as their message. Choosing nothing sends nothing and
 * leaves the card as it was; so does a send that fails, which the chat says.
 */
function useChooseFiles(
  sendPicked: ((send: PickedSend) => Promise<void>) | undefined,
) {
  const [isPending, setIsPending] = useState(false);
  const pick = async ({
    of,
    startingAt,
    title,
  }: {
    of: "files" | "photos";
    startingAt?: string;
    title: string;
  }): Promise<FileUpload.Input[]> => {
    if (of === "files") {
      return rpcClient.utils.showFilesPicker.call({
        message: title,
        ...(startingAt === undefined ? {} : { startingAt }),
      });
    }
    const photos = await rpcClient.mac.choosePhotos.call({ title });
    if (photos === null) {
      throw new Error("This build has no Photos picker.");
    }
    return photos;
  };
  const choose = (asked: {
    of: "files" | "photos";
    picked: SessionMessageDataPart.PickedFiles;
    startingAt?: string;
    title: string;
  }) => {
    if (sendPicked === undefined || isPending) {
      return;
    }
    setIsPending(true);
    void (async () => {
      const [error, files] = await safe(pick(asked));
      if (error) {
        toast.error(
          asked.of === "photos"
            ? "Couldn’t open Photos"
            : "Couldn’t open the file picker",
          { cause: error },
        );
        setIsPending(false);
        return;
      }
      if (files.length === 0) {
        setIsPending(false);
        return;
      }
      // Held once sent: the card goes as the message is written.
      const [failed] = await safe(sendPicked({ files, picked: asked.picked }));
      if (failed) {
        setIsPending(false);
      }
    })();
  };
  return { choose, isAvailable: sendPicked !== undefined, isPending };
}

/**
 * A card the agent put up asking the person to choose files or photos
 * themselves (`pick_files`): its mark beside what to choose, then the button
 * that opens the system's open panel or the Photos picker, and Skip. What
 * they choose is sent as their message, which moves the card past. Only the
 * computer that asked opens the picker, so another one draws the card
 * without its button and says where it waits.
 */
function PickAskCard({
  ask,
  chatId,
  sendPicked,
  stack,
}: {
  ask: PickAsk;
  chatId: ChatId;
  sendPicked: ((send: PickedSend) => Promise<void>) | undefined;
  /** Every open ask, this one first, for the count and the skip to all. */
  stack: readonly DockAsk[];
}) {
  const declineAll = useMutation(
    rpcClient.workspace.permissions.declineAll.mutationOptions(onAnswerError),
  );
  const dismiss = useMutation(
    rpcClient.workspace.permissions.dismiss.mutationOptions(onAnswerError),
  );
  const chooseFiles = useChooseFiles(sendPicked);
  const busy =
    declineAll.isPending || dismiss.isPending || chooseFiles.isPending;
  const title = `Choose ${ask.what}`;
  return (
    <div
      className="relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none"
      data-pick-ask={ask.id}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center">
          {ask.of === "photos" ? (
            <MacAppIcon app="Photos" />
          ) : (
            <FilesIcon className="size-6 text-muted-foreground" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <p className="text-sm font-medium">{title}</p>
            <StackControls
              busy={busy}
              onDeclineAll={() => {
                declineAll.mutate({ id: chatId });
              }}
              stack={stack}
            >
              Skip all
            </StackControls>
          </div>
          {ask.why && (
            <p className="text-[13px] text-muted-foreground">{ask.why}</p>
          )}
          {ask.here ? null : (
            <p className="text-[13px] text-muted-foreground">
              {`You can choose ${ask.of} on ${ask.computer}.`}
            </p>
          )}
          <div className="mt-2 flex items-center gap-2">
            {ask.here && chooseFiles.isAvailable ? (
              <AnswerButton
                disabled={false}
                held={busy}
                onClick={() => {
                  chooseFiles.choose({
                    of: ask.of,
                    picked: { ask: ask.id, card: "pick", of: ask.of },
                    title,
                  });
                }}
                pending={chooseFiles.isPending}
              >
                {ask.of === "photos" ? "Choose photos…" : "Choose files…"}
              </AnswerButton>
            ) : null}
            <AnswerButton
              className="text-muted-foreground"
              disabled={false}
              held={busy}
              onClick={() => {
                dismiss.mutate({ askId: ask.id, id: chatId });
              }}
              pending={dismiss.isPending}
              variant="ghost"
            >
              Skip
            </AnswerButton>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A command the agent asked to run as an administrator: the agent's line on
 * what it changes, then the exact command, which is what runs, with a copy
 * for running it by hand. Run as administrator hands off to the system's own
 * prompt on the computer that asked, the only one that runs it; another
 * computer can only say no, and says where to run it. Under the answers, the
 * other ways on: asking what it does (a message of the person's own, which
 * leaves the card up), trying without an administrator, and running it by
 * hand, which copies it as the system's terminal takes it and waits for
 * Done.
 */
function AdminAskCard({
  allow,
  ask,
  decline,
  ranByHand,
  sendMessage,
  stackControls,
  withoutAdmin,
}: {
  allow: Omit<Parameters<typeof AnswerButton>[0], "children">;
  ask: Ask;
  decline: Omit<Parameters<typeof AnswerButton>[0], "children">;
  ranByHand: Omit<Parameters<typeof AnswerButton>[0], "children">;
  sendMessage: ((prompt: string) => void) | undefined;
  stackControls: ReactNode;
  withoutAdmin: Omit<Parameters<typeof AnswerButton>[0], "children">;
}) {
  const reason = ask.askers[0]?.reason;
  const waiting = ask.status === "admin-prompt";
  // I'll run it myself, on the computer the command is about: copied, and
  // waiting for Done.
  const [byHand, setByHand] = useState(false);
  const runningByHand = byHand && ask.here && !waiting;
  const handCommand = commandByHand(ask.target);
  const shown = runningByHand ? handCommand : ask.target;
  return (
    <div
      className="relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none"
      data-admin-ask={ask.id}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheckIcon className="size-4 shrink-0 text-muted-foreground" />
          {ask.here
            ? "Run as administrator?"
            : `Run as administrator on ${ask.computer}?`}
        </p>
        {stackControls}
      </div>
      {reason ? (
        <p className="mt-0.5 pl-6 text-[13px] text-muted-foreground">
          {reason}
        </p>
      ) : null}
      <div className="group/command relative mt-2.5 rounded-xl bg-muted/50">
        <div
          className="max-h-40 overflow-auto scroll-fade-y py-2 pr-10 pl-3"
          data-admin-command=""
        >
          <BashCommandPreview
            className="text-[13px] leading-5 [&_pre]:break-all [&_pre]:whitespace-pre-wrap"
            command={shown}
          />
        </div>
        <CopyButton
          className="absolute top-1 right-1 grid size-7 place-items-center rounded-md bg-card text-muted-foreground opacity-0 shadow-xs ring-1 ring-border group-hover/command:opacity-100 hover:text-foreground focus-visible:opacity-100"
          iconSize={16}
          label="Copy command"
          onCopy={async () => {
            await navigator.clipboard.writeText(shown);
          }}
          tooltip="Copy command"
        />
      </div>
      {runningByHand ? (
        <p className="mt-2 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <CheckIcon className="size-3.5 shrink-0" />
          {osConventions().adminPasteLine}
        </p>
      ) : null}
      {waiting ? (
        <p className="mt-3 flex min-h-8 items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" delay={0} />
          {ask.here
            ? osConventions().adminPromptWait
            : `Waiting on ${ask.computer}`}
        </p>
      ) : ask.here ? (
        <ButtonRow className="mt-3">
          {runningByHand ? (
            <>
              <AnswerButton {...ranByHand}>Done</AnswerButton>
              <AnswerButton
                className="ml-auto text-muted-foreground"
                disabled={false}
                held={ranByHand.held}
                onClick={() => {
                  setByHand(false);
                }}
                pending={false}
                variant="ghost"
              >
                Back
              </AnswerButton>
            </>
          ) : (
            <>
              <AnswerButton {...allow}>Run as administrator</AnswerButton>
              <AnswerButton
                {...decline}
                className="ml-auto text-muted-foreground"
                variant="ghost"
              >
                Don’t allow
              </AnswerButton>
            </>
          )}
        </ButtonRow>
      ) : (
        <div className="mt-3 flex items-center gap-2">
          <p className="mr-auto text-[13px] text-muted-foreground">
            {`Open this chat on ${ask.computer} to run it.`}
          </p>
          <AnswerButton
            {...decline}
            className="text-muted-foreground"
            variant="ghost"
          >
            Don’t allow
          </AnswerButton>
        </div>
      )}
      {waiting || runningByHand ? null : (
        <ButtonRow
          align="start"
          className="mt-2.5 gap-1 border-t border-border pt-2 data-stacked:gap-0.5"
        >
          {sendMessage ? (
            <ChoiceLink
              icon={QuestionIcon}
              onClick={() => {
                sendMessage("What does this do?");
              }}
            >
              What does this do?
            </ChoiceLink>
          ) : null}
          <ChoiceLink
            held={withoutAdmin.held}
            icon={ArrowBendUpRightIcon}
            onClick={withoutAdmin.onClick}
            pending={withoutAdmin.pending}
          >
            Try without administrator
          </ChoiceLink>
          {ask.here ? (
            <ChoiceLink
              icon={TerminalWindowIcon}
              onClick={() => {
                navigator.clipboard.writeText(handCommand).then(
                  () => {
                    setByHand(true);
                  },
                  (error: unknown) => {
                    toast.error("Couldn’t copy the command", { cause: error });
                  },
                );
              }}
            >
              I’ll run it myself
            </ChoiceLink>
          ) : null}
        </ButtonRow>
      )}
    </div>
  );
}

/**
 * A command as a person runs it as an administrator themselves: in an
 * administrator's PowerShell as it is, since Windows runs it as PowerShell;
 * elsewhere after sudo, a command of several parts through bash as the
 * card would run it, so sudo covers every part.
 */
export function commandByHand(command: string): string {
  if (currentOs() === "windows") {
    return command;
  }
  return /[;&|<>\n`]|\$\(/u.test(command)
    ? `sudo /bin/bash -c '${command.replaceAll("'", String.raw`'\''`)}'`
    : `sudo ${command}`;
}

/** One of an admin card's quiet ways on, under its answers. */
function ChoiceLink({
  children,
  held = false,
  icon: Icon,
  onClick,
  pending = false,
}: {
  children: ReactNode;
  held?: boolean;
  icon: typeof QuestionIcon;
  onClick: (() => void) | undefined;
  pending?: boolean;
}) {
  return (
    <button
      aria-disabled={held || undefined}
      className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:bg-foreground/6 hover:text-foreground focus-visible:bg-foreground/6 focus-visible:text-foreground"
      onClick={held ? undefined : onClick}
      type="button"
    >
      {pending ? (
        <Spinner className="size-3.5" delay={0} />
      ) : (
        <Icon className="size-3.5 shrink-0" />
      )}
      {children}
    </button>
  );
}

/**
 * A page of the chat's the agent handed the person (`instrument window
 * wait`): what the agent asks them to do and why, then Skip and Done. Beside
 * the page itself it has the page's mark in a tile; with the page out of
 * sight, a picture of it, and Show Page as its main button. Pressing the mark,
 * the picture or the words brings that tab up in its group too.
 */
function PageWaitCard({
  ask,
  chatId,
  dismiss,
  done,
  elsewhere,
  skip,
}: {
  ask: Ask;
  chatId: ChatId;
  dismiss: Omit<Parameters<typeof AnswerButton>[0], "children">;
  done: Omit<Parameters<typeof AnswerButton>[0], "children">;
  elsewhere: string | undefined;
  skip: Omit<Parameters<typeof AnswerButton>[0], "children">;
}) {
  const windowTabs = useWindowTabs();
  const asker = ask.askers[0];
  const title =
    asker?.title ||
    `Waiting for you on ${hostOf(ask.page?.url) || "this page"}`;
  // The ask names the tab by the id agents name it by.
  const tab = tabNamed(windowTabs.allTabs, ask.target);
  const appWindow = useContext(WindowContext);
  const showTabless = useMutation(
    rpcClient.workspace.browser.showPage.mutationOptions(),
  );
  const showPage = () => {
    // A page kept in no group gets its tab beside the chat first.
    if (tab && tab.group === undefined) {
      showTabless.mutate({ chatId, tabId: tab.id });
      return;
    }
    const id = tab?.id ?? ask.target;
    if (appWindow?.showTab?.(id) !== true) {
      windowTabs.select(id);
    }
  };
  // Whether the page is on screen now: its group is, and its side has it up.
  const isShowing =
    tab?.group !== undefined &&
    tab.group === windowTabs.groupOnScreen &&
    windowTabs.layoutOf(tab.group).sides.some((side) => side.up === tab.id);
  if (!isShowing) {
    const mark = (
      <span className="grid size-full place-items-center">
        <PageFavicon
          className="size-7"
          hasTooltip={false}
          url={ask.page?.url}
        />
      </span>
    );
    return (
      <div className="relative grid animate-in grid-cols-[auto_minmax(0,1fr)] grid-rows-[1fr_auto] gap-x-3.5 gap-y-2 rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none">
        {/* The words beside it are the same press, named. */}
        <button
          aria-hidden
          className="row-span-2 h-23 w-33 overflow-hidden rounded-lg border border-border bg-background @max-sm/asks:row-span-1"
          data-page-wait-picture
          onClick={showPage}
          tabIndex={-1}
          type="button"
        >
          {tab?.kind === "page" && elsewhere === undefined ? (
            <WaitingPagePicture fallback={mark} tab={tab} />
          ) : (
            mark
          )}
        </button>
        <button
          className="flex flex-col gap-y-0.5 self-start rounded-lg text-left"
          data-page-wait={ask.target}
          onClick={showPage}
          type="button"
        >
          <span className="text-sm font-medium">{title}</span>
          {asker?.reason ? (
            <span className="text-[13px] text-muted-foreground">
              {asker.reason}
            </span>
          ) : null}
        </button>
        <div className="flex flex-wrap items-center justify-end gap-2 @max-sm/asks:col-span-2">
          {elsewhere ? (
            <>
              <p className="mr-auto text-[13px] text-muted-foreground">
                {elsewhere}
              </p>
              <AnswerButton
                {...dismiss}
                className="text-muted-foreground"
                variant="ghost"
              >
                Dismiss
              </AnswerButton>
            </>
          ) : (
            <>
              <AnswerButton
                {...skip}
                className="mr-auto -ml-2 text-muted-foreground @max-sm/asks:ml-0"
                variant="ghost"
              >
                {WAIT_CARD_WORDS.skip}
              </AnswerButton>
              {/* With the tab closed there is no page to go to first. */}
              <AnswerButton {...done} variant={tab ? "outline" : "brand"}>
                {WAIT_CARD_WORDS.done}
              </AnswerButton>
              <AnswerButton
                disabled={false}
                onClick={showPage}
                pending={false}
                variant={tab ? "brand" : "outline"}
              >
                {WAIT_CARD_WORDS.show}
              </AnswerButton>
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none">
      {/* Narrow, the reason runs under the icon rather than beside it, so
          the words get the card's whole width. */}
      <button
        className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 rounded-lg text-left"
        data-page-wait={ask.target}
        onClick={showPage}
        type="button"
      >
        <span className="row-span-2 grid size-9 place-items-center rounded-lg border border-border bg-background @max-sm/asks:row-span-1">
          <PageFavicon
            className="size-5"
            hasTooltip={false}
            url={ask.page?.url}
          />
        </span>
        <span className="text-sm font-medium @max-sm/asks:self-center">
          {title}
        </span>
        {asker?.reason ? (
          <span className="text-[13px] text-muted-foreground @max-sm/asks:col-span-2 @max-sm/asks:mt-1.5">
            {asker.reason}
          </span>
        ) : null}
      </button>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 pl-12 @max-sm/asks:pl-0">
        <AnswerButton
          {...skip}
          className="text-muted-foreground"
          variant="ghost"
        >
          {WAIT_CARD_WORDS.skip}
        </AnswerButton>
        <AnswerButton {...done}>{WAIT_CARD_WORDS.done}</AnswerButton>
      </div>
    </div>
  );
}

/** The waited-on page's picture, from its top, or `fallback` while there is none. */
function WaitingPagePicture({
  fallback,
  tab,
}: {
  fallback: ReactNode;
  tab: Parameters<typeof useKeptPagePicture>[0];
}) {
  const url = useKeptPagePicture(tab);
  return url === undefined ? (
    fallback
  ) : (
    <img
      alt=""
      className="size-full object-cover object-top"
      draggable={false}
      src={url}
    />
  );
}

// oxlint-disable studio/no-os-words -- macOS alone asks, refuses or keeps things private this way, so these show only there
/** What a card asks, or says macOS is doing about what it asks for. */
function cardTitle(ask: Ask, name: string): string {
  switch (ask.status) {
    case "macos-asking":
      return ask.kind === "folder"
        ? `Your Mac is asking about ${name}`
        : `Allow Instrument to use ${name}?`;
    case "macos-private":
      return `Your Mac keeps ${name} private`;
    case "macos-refused":
      return ask.kind === "folder"
        ? `Your Mac prevented Instrument from accessing ${name}`
        : ask.automation
          ? `Instrument needs permission to control ${name}`
          : macAppPermission(name).need;
    case "windows-blocked":
      return `Windows is blocking Instrument from changing ${name}`;
    default:
      return ask.file
        ? "Can Instrument change this file?"
        : ask.kind === "folder"
          ? "Can Instrument use this folder?"
          : ask.kind === "location"
            ? "Can Instrument use your location?"
            : "Can Instrument use this app?";
  }
}

/**
 * What another computer's card waits on there, said on a device that can't
 * answer it: an answer given and not yet taken up, one taken that the
 * system there still needs, or a card only that computer's screen answers.
 */
function elsewhereLine(ask: Ask): string {
  if (ask.answered && !ask.answered.taken) {
    return `You answered from ${ask.answered.by}. ${ask.computer} needs to be on for it to take effect.`;
  }
  if (ask.answered) {
    return `You answered from ${ask.answered.by}, and ${ask.computer} needs you to finish it there.`;
  }
  return `You can answer this on ${ask.computer}.`;
}

/** A page's site, the way its address bar shows it; the address itself when it has none. */
function hostOf(url: string | undefined): string {
  if (!url) {
    return "";
  }
  try {
    return withoutWww(new URL(url).host) || url;
  } catch {
    return url;
  }
}

/** The pane of Privacy & Security where what a card asks for is allowed. */
function privacyPane(ask: Ask) {
  if (ask.kind === "folder") {
    return "FilesAndFolders" as const;
  }
  return ask.automation ? "Automation" : privacyPaneForApp(ask.target);
}

/**
 * The ways past a folder or app macOS refused after the person allowed it:
 * for a folder, pick it in the Mac's own panel, which is a lasting grant;
 * for either, turn it on in its pane of System Settings. While Settings is
 * open the card waits the way a sign-in does, asking again each time the
 * window comes back, until macOS lets the app in (and the card goes) or the
 * person cancels.
 */
function MacFixes({
  ask,
  busy,
  chatId,
}: {
  ask: Ask;
  busy: boolean;
  chatId: ChatId;
}) {
  const [inSettings, setInSettings] = useState(false);
  const retry = useMutation(
    rpcClient.workspace.permissions.retry.mutationOptions(onAnswerError),
  );
  const systemSettings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  const tryAgain = () => {
    retry.mutate({ askId: ask.id, id: chatId });
  };
  useEffect(() => {
    if (!inSettings) {
      return;
    }
    window.addEventListener("focus", tryAgain);
    return () => {
      window.removeEventListener("focus", tryAgain);
    };
  });
  const name = useAskTargetName(ask.kind, ask.target);
  const choose = async () => {
    const picked = await rpcClient.utils.showFolderPicker.call({
      buttonLabel: "Allow",
      message: `Choose ${name} to allow Instrument to access this folder.`,
      startingAt: ask.target,
    });
    if (picked) {
      tryAgain();
    }
  };
  const isFolder = ask.kind === "folder";
  return (
    <>
      {isFolder ? (
        <AnswerButton
          disabled={busy || retry.isPending || inSettings}
          onClick={() => {
            void choose();
          }}
          pending={retry.isPending && !inSettings}
        >
          Allow
        </AnswerButton>
      ) : null}
      <Button
        className="relative"
        disabled={busy}
        onClick={() => {
          if (inSettings) {
            setInSettings(false);
            return;
          }
          systemSettings.mutate({ pane: privacyPane(ask) });
          setInSettings(true);
        }}
        size="sm"
        variant={isFolder ? "outline" : "default"}
      >
        {/* The label stays in place, unseen, under the waiting state, so
        the button keeps its width and nothing beside it moves. */}
        <span className={cn(inSettings && "invisible")}>
          Open System Settings
        </span>
        {inSettings ? (
          <span className="absolute inset-0 flex items-center justify-center gap-1.5">
            <Spinner className="size-3.5" delay={0} />
            Cancel
          </span>
        ) : null}
      </Button>
    </>
  );
}
// oxlint-enable studio/no-os-words

/**
 * The ways past Windows' ransomware protection keeping the app's programs
 * out of a folder: let exactly those through, behind Windows' own prompt
 * for an administrator's yes, which wakes the chat to try again; or allow
 * them by hand in Windows Security, then try again.
 */
function WindowsFixes({
  ask,
  busy,
  chatId,
}: {
  ask: Ask;
  busy: boolean;
  chatId: ChatId;
}) {
  const [inSecurity, setInSecurity] = useState(false);
  const allow = useMutation(
    rpcClient.workspace.permissions.allowThroughProtection.mutationOptions({
      ...onAnswerError,
      onSuccess: ({ outcome }) => {
        if (outcome === "failed") {
          toast.error(
            "Error changing Windows settings. Try Windows Security instead.",
          );
        }
      },
    }),
  );
  const retry = useMutation(
    rpcClient.workspace.permissions.retry.mutationOptions(onAnswerError),
  );
  const security = useMutation(
    rpcClient.features.openRansomwareProtection.mutationOptions(),
  );
  const working = busy || allow.isPending || retry.isPending;
  return (
    <>
      <AnswerButton
        disabled={working}
        onClick={() => {
          allow.mutate({ askId: ask.id, id: chatId });
        }}
        pending={allow.isPending}
      >
        Allow
      </AnswerButton>
      {inSecurity ? (
        <AnswerButton
          disabled={working}
          onClick={() => {
            retry.mutate({ askId: ask.id, id: chatId });
          }}
          pending={retry.isPending}
          variant="outline"
        >
          Try again
        </AnswerButton>
      ) : (
        <AnswerButton
          disabled={working}
          onClick={() => {
            security.mutate(undefined);
            setInSecurity(true);
          }}
          pending={false}
          variant="outline"
        >
          Open Windows Security
        </AnswerButton>
      )}
    </>
  );
}

/**
 * One answer. Pressed, it keeps its label and every answer stops taking
 * clicks (`held`) while looking as it did, since the card usually goes a
 * moment later and dimming it first makes it flicker; only a wait long
 * enough to notice (the first macOS prompt for a folder) covers the label
 * with a spinner, at the button's own width.
 */
function AnswerButton({
  children,
  className,
  disabled,
  held = false,
  onClick,
  pending,
  variant = "brand",
}: {
  children: string;
  className?: string;
  disabled: boolean;
  held?: boolean;
  onClick: () => void;
  pending: boolean;
  variant?: "brand" | "ghost" | "outline";
}) {
  return (
    <Button
      aria-disabled={held || undefined}
      className={cn("relative", className)}
      disabled={disabled}
      onClick={held ? undefined : onClick}
      size="sm"
      variant={variant}
    >
      {children}
      {pending ? (
        <Delayed>
          <span className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-inherit">
            <Spinner className="size-3.5" delay={0} />
          </span>
        </Delayed>
      ) : null}
    </Button>
  );
}

/**
 * The answer sits among the turn's step rows on their metrics (`RowLine`): a
 * 28px line, its icon centered in the 20px mark column, the label's size.
 */
const NOTE_ROW =
  "flex min-h-7 min-w-0 items-center gap-2 text-sm text-muted-foreground";
const NOTE_MARK = "flex size-5 shrink-0 items-center justify-center";

/** The line that marks why the chat woke: what the user answered to an ask. */
export function PermissionAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.PermissionAnswerDataPart;
}) {
  const openSettings = useOpenSettings();
  const shown = useAskTargetName(data.kind, data.target);
  if (data.kind === "admin") {
    return <AdminAnswerNote data={data} />;
  }
  if (data.kind === "page") {
    const site = hostOf(data.page?.url) || "the page";
    return (
      <p className={NOTE_ROW}>
        <span className={NOTE_MARK}>
          <PageFavicon
            className="size-3.5"
            hasTooltip={false}
            url={data.page?.url}
          />
        </span>
        <span>
          {data.answer === "declined"
            ? `You skipped this on ${site}.`
            : `You finished on ${site}.`}
        </span>
      </p>
    );
  }
  return (
    <p className={NOTE_ROW}>
      <span className={NOTE_MARK}>
        {data.kind === "location" ? (
          <MapPinIcon className="size-3.5" />
        ) : data.answer === "declined" ? (
          <ShieldSlashIcon className="size-3.5" />
        ) : (
          <ShieldCheckIcon className="size-3.5" />
        )}
      </span>
      <span>
        {data.answer !== "declined" && data.through === "windows-protection"
          ? `Windows now lets Instrument change ${shown}.`
          : data.answer !== "declined" && data.through === "macos"
            ? `Instrument can now use ${shown}.`
            : data.answer === "allowed" && data.home
              ? "You allowed your home folder in this chat."
              : data.answer === "allowed"
                ? `You allowed ${shown} in this chat.`
                : data.answer === "always"
                  ? `You allowed ${shown} for every chat.`
                  : data.macosPrivate
                    ? // oxlint-disable-next-line studio/no-os-words -- only a macOS-private folder's answer
                      `Your Mac keeps ${shown} private.`
                    : `You didn’t allow ${shown} in this chat.`}
      </span>
      {data.answer === "always" ? (
        // Where an answer for every chat is taken back.
        <button
          className="font-medium text-foreground/80 underline decoration-border underline-offset-2 hover:decoration-foreground/50"
          onClick={() => {
            openSettings({ tab: "Permissions" });
          }}
          type="button"
        >
          Settings
        </button>
      ) : null}
    </p>
  );
}

/** The row's words and mark for each way a command run as an administrator ended. */
const ADMIN_OUTCOME_ROWS = {
  "by-hand": { Icon: TerminalWindowIcon, lead: "You ran" },
  failed: { Icon: ShieldWarningIcon, lead: "Couldn’t run as administrator" },
  "not-allowed": { Icon: ShieldSlashIcon, lead: "Not allowed" },
  ran: { Icon: ShieldCheckIcon, lead: "Ran as administrator" },
  unknown: {
    Icon: ShieldWarningIcon,
    lead: "Interrupted while running as administrator",
  },
  "without-admin": { Icon: ShieldSlashIcon, lead: "Not run as administrator" },
} satisfies Record<AdminOutcome["is"], { Icon: Icon; lead: string }>;

/**
 * How a command run as an administrator went, as the row the chat woke on:
 * what happened and the command, opening to the command and what it
 * printed.
 */
function AdminAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.PermissionAnswerDataPart;
}) {
  const [open, setOpen] = useState(false);
  const outcome = adminOutcome(data);
  const { Icon, lead } = ADMIN_OUTCOME_ROWS[outcome.is];
  return (
    <div className="min-w-0">
      <button
        aria-expanded={open}
        className={cn(NOTE_ROW, "w-full rounded-md text-left")}
        data-admin-note={data.ask}
        onClick={() => {
          setOpen((was) => !was);
        }}
        type="button"
      >
        <span className={NOTE_MARK}>
          <Icon className="size-3.5" />
        </span>
        <span className="min-w-0 truncate">
          {`${lead}: `}
          <span className="font-mono text-[13px]">{data.target}</span>
        </span>
        <CaretRightIcon
          className={cn(
            "size-3 shrink-0 transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <div className="mt-1 mb-2 ml-7 rounded-xl bg-muted/50 px-3 py-2">
          <BashCommandPreview command={data.target} />
          {outcome.is === "ran" && outcome.output !== "" ? (
            <pre className="mt-2 max-h-60 overflow-auto scroll-fade-y font-mono text-[12.5px] leading-5 break-all whitespace-pre-wrap text-foreground/80">
              {outcome.output}
            </pre>
          ) : null}
          {outcome.is === "ran" && outcome.exitCode !== 0 ? (
            <p className="mt-2 text-[13px] text-muted-foreground">
              {`Exit code ${outcome.exitCode}`}
            </p>
          ) : null}
          {outcome.is === "failed" ? (
            <p className="mt-2 text-[13px] text-muted-foreground">
              {outcome.message}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
