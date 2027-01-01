import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { FileLead, moreWords } from "@/client/components/toast-leads";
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
} from "@/client/components/ui/alert-dialog";
import {
  filesOf,
  type OpenEditor,
  saveOpenEditors,
} from "@/client/lib/unsaved-files";
import { type UnsavedFiles } from "@/shared/unsaved-files";
import { shownName } from "@instrument-org/shared";
import { useRef, useState } from "react";

/** A close waiting on the question. */
interface Asking {
  cancel: (() => void) | undefined;
  /** Goes on with the close, handed what lets the changes go once it is sure to happen. */
  close: (discard: () => void) => void;
  editors: OpenEditor[];
  /** The tabs it closes, to know the same close asked for again. */
  tabIds: "all" | readonly string[];
}

/**
 * Asks before a close that loses changes to a file: one open in the closing
 * tabs whose changes a last save could not get to disk. A close with nothing
 * unsaved goes ahead at once, and one whose saves land goes ahead then.
 * Closes asked for together (Close Other Tabs closing tab by tab) share one
 * question, asked once the last of their saves has settled, and so do those
 * asked for while it is up. A save that is only slow goes on under the
 * question, and the close goes ahead by itself once it lands.
 */
export function useDiscardBeforeClosing() {
  const asking = useRef<Asking[]>([]);
  const saving = useRef<Pick<Asking, "tabIds">[]>([]);
  // What the dialog shows, kept through its exit once answered.
  const [shown, setShown] = useState<UnsavedFiles>({
    areSavesUnderWay: false,
    paths: [],
  });
  const [isOpen, setOpen] = useState(false);

  const ask = (
    tabIds: "all" | readonly string[],
    close: Asking["close"],
    cancel?: () => void,
  ) => {
    // The tab stays up while its save is waited on, for a second press to
    // reach: the close under way answers it.
    const isAskedAlready =
      tabIds !== "all" &&
      tabIds.length > 0 &&
      [...saving.current, ...asking.current].some(
        (each) =>
          each.tabIds !== "all" &&
          tabIds.every((id) => each.tabIds.includes(id)),
      );
    if (isAskedAlready) {
      return;
    }
    const waiting = { tabIds };
    saving.current.push(waiting);
    saveOpenEditors(tabIds, (editors, settled) => {
      saving.current = saving.current.filter((each) => each !== waiting);
      if (editors.length === 0) {
        close(() => {});
      } else {
        const each = { cancel, close, editors, tabIds };
        asking.current.push(each);
        void settled.then(() => {
          lookAgain(each);
        });
      }
      show();
    });
  };

  /** Puts the question up, or its words right, or takes it down with nothing left to ask. */
  const show = () => {
    if (saving.current.length > 0) {
      return;
    }
    if (asking.current.length > 0) {
      setShown(filesOf(asking.current.flatMap((each) => each.editors)));
    }
    setOpen(asking.current.length > 0);
  };

  /** A close whose slow saves are done: gone ahead with where they landed. */
  const lookAgain = (each: Asking) => {
    if (!asking.current.includes(each)) {
      return;
    }
    each.editors = each.editors.filter((editor) => editor.isUnsaved());
    if (each.editors.length === 0) {
      asking.current = asking.current.filter((other) => other !== each);
      each.close(() => {});
    }
    show();
  };

  const settle = (isDiscarding: boolean) => {
    const answered = asking.current;
    asking.current = [];
    setOpen(false);
    for (const { cancel, close, editors } of answered) {
      if (isDiscarding) {
        close(() => {
          for (const editor of editors) {
            editor.discard();
          }
        });
      } else {
        cancel?.();
      }
    }
  };

  const { areSavesUnderWay, paths } = shown;
  const [only, ...others] = paths;
  const isOne = only !== undefined && others.length === 0;
  const dialog = (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          settle(false);
        }
      }}
      open={isOpen}
    >
      <AlertDialogContent>
        <AlertDialogHeader {...(isOne && { lead: <FileLead path={only} /> })}>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>
            {`Your changes to ${isOne ? `“${shownName(only)}”` : "these files"} ${areSavesUnderWay ? "haven’t been saved yet" : "couldn’t be saved"} and will be lost.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!isOne && <FileList paths={paths} />}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          {/* It comes up by itself over someone typing, whose next Return
              must not throw the typing away. */}
          <AlertDialogAction
            isDefault={false}
            onClick={() => {
              settle(true);
            }}
            variant="destructive"
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { ask, dialog };
}

/** How many files the question lists before it counts the rest. */
const MOST_LISTED = 5;

/** The files whose changes a close loses. */
function FileList({ paths }: { paths: readonly string[] }) {
  const more = paths.length - MOST_LISTED;
  return (
    <AlertDialogBody>
      <ul className="overflow-hidden rounded-xl border py-1 text-sm">
        {paths.slice(0, MOST_LISTED).map((path) => (
          <li className="flex h-9 items-center gap-2.5 px-3" key={path}>
            <FileTypeIcon
              className="size-4 shrink-0"
              fileName={shownName(path)}
            />
            <span className="min-w-0 truncate">{shownName(path)}</span>
          </li>
        ))}
        {more > 0 && (
          <li className="flex h-9 items-center pr-3 pl-9.5 text-muted-foreground">
            {moreWords(more)}
          </li>
        )}
      </ul>
    </AlertDialogBody>
  );
}
