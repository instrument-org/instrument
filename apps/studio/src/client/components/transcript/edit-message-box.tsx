import { CancelButton } from "@/client/components/ui/answer-buttons";
import { type TurnOpener, type ChatId } from "@instrument-org/workspace/client";
import { useStore } from "jotai";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { storedWordsAtom } from "@/client/atoms/prompt-value";

import {
  type AttachedItem,
  PromptInput,
  type PromptInputRef,
} from "../prompt-input";
import { useDraftStaging } from "../draft-staging";
import { normalizeAttachmentFilePath } from "../sent-file-chips";
import { type MessageEditing } from "./message-editing";
import { editDraftKey, editItems } from "./open-edits";
import { useTranscriptHostPaths } from "./transcript-data";

/**
 * A message the person sent, open in a box like the reply box where it
 * stands, with the files that went with it. Nothing is stopped or replaced
 * until Send; Cancel and Escape put the message back. What it holds is kept
 * until then (`open-edits.ts`), so the box comes back as it was left when the
 * chat is drawn again, without taking the caret. A reload keeps its words
 * alone; its files and folders are then the message's own again.
 */
export function EditMessageBox({
  chatId,
  editing,
  opener,
}: {
  chatId: ChatId;
  editing: MessageEditing;
  opener: TurnOpener;
}) {
  const ref = useRef<PromptInputRef>(null);
  const { id } = opener.message;
  const files = opener.files.map((file) => ({
    ...file,
    filePath: normalizeAttachmentFilePath(file.filePath),
  }));
  const hostPaths = useTranscriptHostPaths(
    files.map((file) => file.filePath),
    chatId,
  );
  const words = opener.text?.text ?? "";
  const staging = useDraftStaging({ input: ref });
  // Whether a send is waiting for the copies of what the box was given. It
  // goes with the box, so an edit canceled or left meanwhile is not sent.
  const [isCopying, setIsCopying] = useState(false);
  const isUp = useRef(false);
  useEffect(() => {
    isUp.current = true;
    return () => {
      isUp.current = false;
    };
  }, []);
  const draftKey = editDraftKey(id);
  // What the box held when it was last drawn; nothing for one just opened.
  const [left] = useState(() => editItems.get(id));
  const store = useStore();
  const startWith = useEffectEvent(() => {
    ref.current?.swapIn({
      items:
        left?.items ??
        opener.folders.map(
          (folder): AttachedItem => ({
            id: folder.path,
            path: folder.path,
            type: "folder",
          }),
        ),
      prompt: store.get(storedWordsAtom(draftKey)) || words,
    });
    if (!left) {
      ref.current?.focusEnd();
    }
  });
  useLayoutEffect(() => {
    startWith();
  }, []);
  // Where each file is comes a moment after the box, once for each, so one
  // taken out of the box stays out.
  const placed = useRef(new Set(left?.placed));
  useEffect(() => {
    const arrived = files.flatMap((file): AttachedItem[] => {
      const path = hostPaths[file.filePath];
      if (!path || placed.current.has(file.filePath)) {
        return [];
      }
      placed.current.add(file.filePath);
      return [
        {
          id: file.filePath,
          mimeType: file.mimeType,
          name: file.filename,
          path,
          size: file.size,
          type: "file",
        },
      ];
    });
    if (arrived.length > 0) {
      ref.current?.mergeItems({ added: arrived, gone: [] });
    }
  });
  return (
    <div
      // The words at the size the message shows them, not the reply box's.
      className="[--prompt-editor-line:1.375rem] [&_.message-code]:text-[12.6px]! [&_.prompt-editor]:text-[15px] [&_.prompt-editor]:leading-5.5"
      data-slot="edit-message-box"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          !editing.isSending
        ) {
          event.preventDefault();
          event.stopPropagation();
          editing.onCancel();
        }
      }}
    >
      <PromptInput
        autoResizeMaxHeight={400}
        besidePlus={
          <CancelButton
            disabled={editing.isSending}
            onClick={editing.onCancel}
            size="sm"
            variant="ghost"
          >
            Cancel
          </CancelButton>
        }
        draftKey={draftKey}
        isLoading={editing.isSending || isCopying}
        keepsWords
        modelChoice={editing.modelChoice}
        modelURI={editing.modelURI}
        onEscape={editing.isSending ? undefined : editing.onCancel}
        onItemsChange={(items) => {
          editItems.set(id, { items, placed: placed.current });
          staging.keepItems(items);
        }}
        onModelChange={editing.onModelChange}
        onModelChoiceChange={editing.onModelChoiceChange}
        onSubmit={(value) => {
          setIsCopying(true);
          staging.filesOf(value.files).then(
            (sent) => {
              if (!isUp.current) {
                return;
              }
              setIsCopying(false);
              editing.onSend(id, { ...value, files: sent });
            },
            () => {
              // The file that could not be read has left the box, which said so.
              setIsCopying(false);
            },
          );
        }}
        placeholder="Your message"
        ref={ref}
        takesPageFiles={false}
      />
    </div>
  );
}
