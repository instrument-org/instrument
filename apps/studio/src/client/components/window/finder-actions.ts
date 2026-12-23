import { displayLocale } from "@/client/lib/display-locale";
import { type FileTab } from "@/client/atoms/window";
import type {
  FileSystemFileItem,
  FileSystemItem,
} from "@/client/components/extend/file-system-types";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import { currentOs, isMacOS, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { keptInPlaceReason } from "@/shared/instrument-folders";
import { expandHomePath } from "@instrument-org/shared";
import { type ComputerRefusal } from "@instrument-org/workspace/client";
import { ORPCError } from "@orpc/client";
import { fileLine, firstAndMore } from "@/client/components/toast-leads";
import { spokenMessage, toast } from "@/client/lib/toast";
import type { ToastLine } from "@/client/lib/toast-list";
import { nameOf } from "@/shared/window/host-path";

/**
 * A press Quick Look holds, made again for the listing's selected row with
 * the keys held with it: ↑ with the parent folder's key goes up a folder,
 * and Shift widens the selection.
 */
export function rowPress({
  altKey,
  ctrlKey,
  key,
  metaKey,
  shiftKey,
}: KeyboardEvent): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    altKey,
    bubbles: true,
    cancelable: true,
    ctrlKey,
    key,
    metaKey,
    shiftKey,
  });
}

// The files routes' errors that come with a sentence written for people. The
// rest carry the system's own message, which only developer mode shows.
const SPOKEN_FILE_ERRORS = [
  "CANNOT_UNDO",
  "NAME_IN_USE",
  "NAME_INVALID",
  "NOTHING_TO_UNDO",
  "PROTECTED",
];

/** Says a file action didn't happen, with what it was about and the reason when it is one a person can use. */
export function fileActionFailed(
  title: string,
  error: unknown,
  line?: ToastLine,
) {
  const protection = protectionOf(error);
  if (protection) {
    protectionBlocked(protection);
    return;
  }
  toast.error(title, {
    cause: error,
    description: spokenMessage(error, SPOKEN_FILE_ERRORS),
    line: line ?? undoLineOf(error),
  });
}

/** What an undo that was refused was about: the first thing, and how many more. */
function undoLineOf(error: unknown): ToastLine | undefined {
  if (!(error instanceof ORPCError) || error.code !== "CANNOT_UNDO") {
    return undefined;
  }
  const data: unknown = error.data;
  if (
    typeof data !== "object" ||
    data === null ||
    !("paths" in data) ||
    !Array.isArray(data.paths)
  ) {
    return undefined;
  }
  const line = firstAndMore(
    data.paths
      .filter((path): path is string => typeof path === "string")
      .map(nameOf),
  );
  return line && { ...line, isFile: true };
}

/**
 * Says ⌘Z couldn't take the last action back. With nothing left to take
 * back it says nothing, as the system's file manager does.
 */
export function undoFailed(error: unknown) {
  if (error instanceof ORPCError && error.code === "NOTHING_TO_UNDO") {
    return;
  }
  fileActionFailed("Couldn’t undo that", error);
}

/**
 * Puts back each journal entry, the last first, stopping at the first that
 * cannot come back. One already put back another way is passed over.
 */
export async function undoInTurn(
  journalIds: readonly string[],
  onUndone: (undone: RPCOutput["files"]["undo"]) => void,
) {
  for (const journalId of journalIds.toReversed()) {
    const undone = await rpcClient.files.undo
      .call({ journalId })
      .catch((error: unknown) => {
        if (error instanceof ORPCError && error.code === "NOTHING_TO_UNDO") {
          return null;
        }
        throw error;
      });
    if (undone) {
      onUndone(undone);
    }
  }
}

/**
 * Why Files never trashes, renames, duplicates or moves an item, or
 * undefined when it may: one of the computer's own folders, or one of the
 * folders Instrument runs on in `workspace` (`keptInPlaceReason`, which the
 * files routes also check).
 */
function keptInPlaceOf(
  item: FileSystemItem | string,
  workspace: string | undefined,
): string | undefined {
  const hostPath = typeof item === "string" ? item : hostPathOfItem(item);
  if (hostPath === "") {
    return undefined;
  }
  const home = window.api.homeDir;
  return keptInPlaceReason(expandHomePath(hostPath, home), {
    home,
    os: currentOs(),
    workspace,
  });
}

/**
 * Why Files leaves an item where it is, by the workspace the window runs on
 * (`keptInPlaceOf`).
 */
export function useKeptInPlace() {
  const workspace = useWorkspaceFolder();
  return (item: FileSystemItem | string) => keptInPlaceOf(item, workspace);
}

/** Says an action was left undone, and why the folder stays where it is. */
export function keptInPlaceToast(
  title: string,
  reason: string,
  line?: ToastLine,
) {
  toast.error(title, { description: reason, line });
}

/** What Windows' ransomware protection kept out, from a files route's error. */
function protectionOf(
  error: unknown,
): undefined | { folder: string; programs: string[] } {
  if (!(error instanceof ORPCError) || error.code !== "WINDOWS_PROTECTION") {
    return undefined;
  }
  const data: unknown = error.data;
  return typeof data === "object" &&
    data !== null &&
    "folder" in data &&
    typeof data.folder === "string" &&
    "programs" in data &&
    Array.isArray(data.programs)
    ? {
        folder: data.folder,
        programs: data.programs.filter(
          (program): program is string => typeof program === "string",
        ),
      }
    : undefined;
}

/**
 * Says Windows' ransomware protection kept Instrument out of a folder, with
 * Allow: Windows' own prompt for an administrator's yes, which lets the
 * blocked programs and the app through. The person then does again what
 * they were doing.
 */
export function protectionBlocked({
  folder,
  programs,
}: {
  folder: string;
  programs: string[];
}) {
  const line = fileLine({ isFolder: true, path: folder });
  toast.warning("Windows blocked that change", {
    action: {
      label: "Allow",
      onClick: () => {
        void rpcClient.files.allowThroughProtection
          .call({ programs })
          .then(({ outcome }) => {
            if (outcome === "allowed") {
              toast.success("Instrument can change this folder now", {
                description: "Try that again.",
                line,
              });
            } else if (outcome === "failed") {
              toast.error("Couldn’t let Instrument into the folder", {
                description:
                  "You can allow it under Ransomware protection in Windows Security.",
                line,
              });
            }
          })
          .catch((error: unknown) => {
            toast.error("Couldn’t let Instrument into the folder", {
              cause: error,
              line,
            });
          });
      },
    },
    description:
      "Ransomware protection only lets programs it trusts change this folder.",
    line,
  });
}

/** Where an item the browser is showing sits on the Mac. */
export function hostPathOfItem(item: FileSystemItem | undefined) {
  const hostPath = item?.metadata?.hostPath;
  return typeof hostPath === "string" ? hostPath : "";
}

/**
 * What the one toast says a drop or paste did: what was moved or copied into
 * the folder, then what became of anything it replaced and of anything left
 * where it was, so nothing that stopped short goes unmentioned. `named` is
 * what its line and picture are of. Null when there is nothing to say.
 */
export function placedWords({
  changed,
  folderName,
  mode,
  placed,
  skipped,
  there,
}: {
  /** The things that changed before they could be put there. */
  changed: readonly string[];
  folderName: string;
  mode: "copy" | "move";
  placed: readonly {
    how: "copied" | "moved";
    path: string;
    replaced: boolean;
  }[];
  /** How many the person chose to skip, said only when nothing was placed. */
  skipped: number;
  /** The things in the folder already. */
  there: readonly string[];
}): {
  description?: string;
  named: "nothing" | "placed" | "there";
  title: string;
} | null {
  const done = mode === "move" ? "moved" : "copied";
  const count = (items: readonly unknown[]) =>
    `${items.length.toLocaleString(displayLocale)} items`;
  const [onlyThere] = there;
  const [onlyChanged] = changed;
  const leftBehind = [
    onlyThere === undefined
      ? undefined
      : there.length === 1
        ? `${nameOf(onlyThere)} was already there.`
        : `${count(there)} were already there.`,
    onlyChanged === undefined
      ? undefined
      : changed.length === 1
        ? `${nameOf(onlyChanged)} changed before it could be ${done}, so it was left where it was.`
        : `${count(changed)} changed before they could be ${done}, so they were left where they were.`,
  ];
  const [only] = placed;
  if (!only) {
    if (skipped === 0 && changed.length === 0) {
      return there.length === 0
        ? null
        : { named: "there", title: `Already in “${folderName}”` };
    }
    return {
      ...sentences(leftBehind),
      named: "nothing",
      title:
        skipped === 0
          ? `Nothing was ${done}`
          : `You skipped ${skipped === 1 ? "it" : "them"}, so nothing changed`,
    };
  }

  const { trash } = osConventions();
  if (placed.length === 1) {
    return {
      ...sentences([
        only.replaced ? `The old one is in the ${trash}.` : undefined,
        ...leftBehind,
      ]),
      named: "placed",
      title: only.replaced
        ? `Replaced “${nameOf(only.path)}”`
        : `${only.how === "moved" ? "Moved" : "Copied"} to “${folderName}”`,
    };
  }
  const moved = placed.filter((each) => each.how === "moved").length;
  const verb =
    moved === placed.length
      ? "Moved"
      : moved === 0
        ? "Copied"
        : "Moved and copied";
  const replaced = placed.filter((each) => each.replaced);
  return {
    ...sentences([
      replaced.length === 0
        ? undefined
        : replaced.length === 1
          ? `The one they replaced is in the ${trash}.`
          : `The ${count(replaced)} they replaced are in the ${trash}.`,
      ...leftBehind,
    ]),
    named: "placed",
    title: `${verb} ${count(placed)} to “${folderName}”`,
  };
}

function sentences(each: readonly (string | undefined)[]) {
  const said = each.filter((sentence) => sentence !== undefined);
  return said.length === 0 ? {} : { description: said.join(" ") };
}

/** The disk a path on a Mac is on, by where disks are mounted. */
function macDiskOf(path: string) {
  return /^\/Volumes\/[^/]+/u.exec(path)?.[0] ?? "/";
}

/**
 * What the pointer says a drop will do, by the rule the drop itself follows.
 * Only the Mac: elsewhere a drag the app starts offers no move to say.
 */
export function dropEffectOf({
  altKey,
  carried,
  into,
  isMac = isMacOS(),
}: {
  altKey: boolean;
  carried: readonly string[];
  into: string;
  isMac?: boolean;
}) {
  const [first] = carried;
  if (!isMac || !first || altKey) return "copy";
  return macDiskOf(first) === macDiskOf(into) ? "move" : "copy";
}

/**
 * What a paste in the Finder copies: the computer's own list of the files
 * on the clipboard where it has one, else the files the paste event carried.
 * Only files: text on the clipboard beside them, or alone, is never pasted.
 */
export function filesToPaste(
  fromComputer: readonly { isFolder: boolean; path: string }[],
  fromEvent: readonly { hostPath: string; isFolder: boolean }[],
) {
  return fromComputer.length > 0
    ? fromComputer.map((file) => ({
        hostPath: file.path,
        isFolder: file.isFolder,
      }))
    : [...fromEvent];
}

/** A refusal in a line, under a folder opened in place in the list. */
export function refusalLine(reason: ComputerRefusal["reason"]) {
  switch (reason) {
    case "account":
      return "You don’t have permission to open this folder";
    case "app":
      return "This folder is protected";
    case "system":
      return "macOS hasn’t let Instrument read this folder";
  }
}

/** The tab a file opens in: the file by where it is on the computer. */
export function fileTabOf(file: FileSystemFileItem): FileTab | undefined {
  const hostPath = file.metadata?.hostPath;
  if (typeof hostPath !== "string") {
    return;
  }
  return {
    hostPath,
    // A recents row carries its own name: what it is called where it lives,
    // rather than what the list knows it by.
    name: file.name ?? file.path.split("/").at(-1) ?? file.path,
  };
}
