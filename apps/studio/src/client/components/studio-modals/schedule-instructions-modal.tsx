import { scheduleInstructionsModalAtom } from "@/client/atoms/schedule-instructions-modal";
import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Textarea } from "@/client/components/ui/textarea";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import { SEND_KEY, takeSendKey } from "@/client/lib/send-key";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { type ChatId, type Schedule } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useState } from "react";

/**
 * What each run of a scheduled chat does, as its schedule has it, for the
 * person to read and rewrite. A schedule stopped while it is open closes it.
 */
export function ScheduleInstructionsModal() {
  const [state, setState] = useAtom(scheduleInstructionsModalAtom);
  const { content, onExitComplete, openKey } = useDeferredModalState(state);
  const { data: schedule } = useQuery({
    ...chatListOptions(),
    select: (list) =>
      list.find((chat) => chat.id === content?.chatId)?.schedule ?? null,
  });
  const close = () => {
    setState(null);
  };
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={state !== null && Boolean(schedule)}
    >
      {content && schedule && (
        <Instructions
          chatId={content.chatId}
          key={openKey}
          onClose={close}
          onExitComplete={onExitComplete}
          schedule={schedule}
        />
      )}
    </Dialog>
  );
}

function Instructions({
  chatId,
  onClose,
  onExitComplete,
  schedule,
}: {
  chatId: ChatId;
  onClose: () => void;
  onExitComplete: () => void;
  schedule: Schedule;
}) {
  const saved = schedule.instructions ?? "";
  // Only what the person typed: until then it follows the schedule, which the
  // agent may change while this is open.
  const [typed, setTyped] = useState<string>();
  const text = typed ?? saved;
  const isEdited = text.trim() !== saved.trim();
  const save = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t save the instructions", { cause: error });
      },
      onSuccess: () => {
        toast.success("Instructions saved");
        onClose();
      },
    }),
  );
  const submit = () => {
    if (isEdited && !save.isPending) {
      save.mutate({
        change: { instructions: text, kind: "instruct" },
        id: chatId,
      });
    }
  };
  return (
    <DialogContent
      edits={isEdited ? "unsaved" : undefined}
      maxWidth="35rem"
      onExitComplete={onExitComplete}
    >
      <DialogTitle>What “{schedule.name}” does</DialogTitle>
      <DialogDescription>
        {APP_NAME} follows these instructions every time it runs.
      </DialogDescription>
      <DialogBody className="pt-1">
        <Textarea
          aria-label="Instructions"
          className="max-h-[50vh] min-h-40 overflow-y-auto leading-5.5 scroll-fade-none"
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onKeyDown={(event) => {
            if (takeSendKey(event)) {
              submit();
            }
          }}
          placeholder="None yet. Each run follows what you asked for in this chat."
          value={text}
        />
      </DialogBody>
      <DialogFooter>
        <CancelButton onClick={onClose} variant="ghost-muted">
          Cancel
        </CancelButton>
        <DefaultButton
          disabled={!isEdited || save.isPending}
          keys={SEND_KEY}
          onClick={submit}
        >
          Save
        </DefaultButton>
      </DialogFooter>
    </DialogContent>
  );
}
