import { KEPT_COPY } from "@/client/lib/computer-file-url";
import { shownName } from "@instrument-org/shared";
import { folderOf } from "@/shared/window/host-path";
import { FileRowPicture } from "@/client/components/file-row-picture";
import { useAgentSessionStatus } from "@/client/hooks/use-agent-session-status";
import { aboutFiles } from "@/client/components/toast-leads";
import { displayLocale } from "@/client/lib/display-locale";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "../lib/styles";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

/** How many names the line about files Undo leaves spells out. */
const MOST_NAMED = 3;

/**
 * The chat's replies Undo would change a file for. Read again each time the
 * chat stops working, since a turn keeps its versions as it ends; every
 * footer shares the one read.
 */
function useUndoableReplies(chatId: ChatId) {
  const query = useQuery(
    rpcClient.workspace.chats.undoableReplies.queryOptions({
      input: { id: chatId },
      staleTime: 0,
    }),
  );
  const { isChatRunning } = useAgentSessionStatus({
    id: chatId,
    sessionId: undefined,
  });
  const wasRunning = useRef(isChatRunning);
  const { refetch } = query;
  useEffect(() => {
    if (wasRunning.current && !isChatRunning) {
      void refetch({ cancelRefetch: false });
    }
    wasRunning.current = isChatRunning;
  }, [isChatRunning, refetch]);
  return query;
}

/**
 * The footer's Undo changes button and the dialog that asks first: puts
 * back each file the reply changed as it was before the reply's turn. Shown
 * only for a reply Undo would change a file for. Each file goes back the
 * way a restore does, so its versions list keeps what this replaces.
 */
export function UndoReplyFiles({
  chatId,
  messageIds,
}: {
  chatId: ChatId;
  /** The reply's messages that handed files over, of which Undo is named for one. */
  messageIds: readonly StoreId.Message[];
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const undoable = useUndoableReplies(chatId);
  const reply = undoable.data?.findLast((each) =>
    messageIds.includes(each.messageId),
  );
  if (reply === undefined) {
    return null;
  }
  const { back, messageId, stay } = reply;
  // Every file was edited, or put back, since the button last showed.
  const sayChanged = () => {
    toast.info(
      back.length === 1
        ? "That file has changed since this reply"
        : "Those files have changed since this reply",
    );
  };
  const ask = async () => {
    const { data } = await undoable.refetch({ cancelRefetch: false });
    if (data?.some((each) => each.messageId === messageId)) {
      setOpen(true);
    } else {
      sayChanged();
    }
  };
  const undo = async () => {
    setUndoing(true);
    const done = await rpcClient.workspace.chats.undoReplyFiles
      .call({ id: chatId, messageId })
      .catch((error: unknown) => {
        toast.error("Couldn’t undo those changes", { cause: error });
        return undefined;
      });
    setUndoing(false);
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.chats.fileVersions.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.chats.undoableReplies.key(),
      }),
    ]);
    if (!done) {
      return;
    }
    setOpen(false);
    const { restored } = done;
    if (restored.length === 0) {
      sayChanged();
      return;
    }
    toast(
      restored.length === 1
        ? "Restored the file"
        : `Restored ${restored.length.toLocaleString(displayLocale)} files`,
      aboutFiles(restored.map((path) => ({ path }))),
    );
  };
  const named = stay.slice(0, MOST_NAMED).join(", ");
  const more = stay.length - MOST_NAMED;
  return (
    <>
      <button
        className={cn(
          SHARED.messageFooterButton,
          "flex items-center gap-1 px-1.5 text-xs whitespace-nowrap",
        )}
        aria-label="Undo changes"
        onClick={() => {
          void ask();
        }}
        type="button"
      >
        <ArrowCounterClockwiseIcon size={MESSAGE_FOOTER_ICON_SIZE} />
        {/* The footer drops it on its narrowest row. */}
        <span data-undo-label="">Undo changes</span>
      </button>
      <AlertDialog onOpenChange={setOpen} open={open}>
        <AlertDialogContent maxWidth="28rem">
          <AlertDialogHeader>
            <AlertDialogTitle>Undo this reply’s changes?</AlertDialogTitle>
            <AlertDialogDescription>
              {back.length === 1
                ? "This file will be restored to the version before this reply. You can still get the current version from its version list."
                : `These ${String(back.length)} files will be restored to the versions before this reply. You can still get the current versions from each file’s version list.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody className="max-h-72">
            <ul className="space-y-2">
              {back.map(({ copy, file }) => (
                <li className="flex min-w-0 items-center gap-3" key={file}>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <FileRowPicture
                      hostPath={file}
                      version={undoable.dataUpdatedAt}
                    />
                    <ArrowRightIcon className="size-3 text-muted-foreground" />
                    <FileRowPicture hostPath={copy} version={KEPT_COPY} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm">{shownName(file)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {shownName(folderOf(file))}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            {stay.length > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                {more > 0
                  ? `${named} and ${String(more)} more stay as they are.`
                  : `${named} ${stay.length === 1 ? "stays as it is" : "stay as they are"}.`}
              </p>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={undoing}
              onClick={(event) => {
                // Closed once the files are back, so a failure leaves the
                // dialog up to try again.
                event.preventDefault();
                void undo();
              }}
            >
              Undo changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
