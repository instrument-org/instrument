import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { shownName } from "@instrument-org/shared";
import { FolderRow } from "@/client/components/folder-row";
import { FolderTrail } from "@/client/components/folder-trail";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  useCloseDialog,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { joinHostPath } from "@/shared/window/host-path";
import {
  projectColor,
  starterColor,
  starterIcon,
} from "@/client/components/window/project-colors";
import { ProjectMark } from "@/client/components/window/project-mark";
import {
  ColorRow,
  ProjectMarkPicker,
} from "@/client/components/window/project-mark-picker";
import { useOutputFolder } from "@/client/lib/output-folder";
import { showInFolder, showInFolderLabel } from "@/client/lib/show-in-files";
import { spokenMessage, toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { PROJECTS_FOLDER_NAME } from "@instrument-org/workspace/client";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { type ReactNode, useRef, useState } from "react";

/** What the user chooses about a project: its name, its mark, its tint and its folders. */
export interface ProjectChoice {
  color: string;
  /** Its mark when it is an emoji; empty when it is an icon. */
  emoji: string;
  /**
   * Its primary folder, by its path: one the person picked, or, unset, a new
   * one in `Projects/` for a new project and the one it has for a project
   * being changed.
   */
  folder?: string;
  /** Its other folders on this computer, after its primary folder. */
  folders: ProjectFolder[];
  /** Its mark when it is a Phosphor icon, by name; empty when it is an emoji. */
  icon: string;
  name: string;
}

/** How long a project's name may run: a row's worth, since that is where it is read. */
const PROJECT_NAME_MAX = 24;

// eslint-disable-next-line no-control-regex -- control characters are what the pattern rejects
const NOT_IN_A_FOLDER_NAME = /[<>:"/\\|?*\u0000-\u001F]/;

interface ProjectFolder {
  path: string;
}

/** A project being changed, as its details read it. */
export interface EditedProject {
  color?: string;
  emoji?: string;
  /** Its primary folder on this computer, there on disk or not. */
  folder?: string;
  folders?: ProjectFolder[];
  /** Where its folder was, for a computer that has none for it. */
  hints?: { folderName?: string; shownPath?: string };
  icon?: string;
  id: string;
  /** The `AGENTS.md` or `CLAUDE.md` in its folder, where it has one. */
  instructionsPath?: string;
  /** Its primary folder is not on disk here. */
  missing?: true;
  name: string;
}

/**
 * A project's name, mark, tint and folders, the same fields whether the
 * project is being made or changed.
 *
 * Making one (`create`) starts from a fresh mark and a new folder in
 * `Projects/`, or a folder the person picks. Changing one (`edit`) starts
 * from the project as it stands, hands back only what changed, offers its
 * instructions as a file, and offers deleting it at its foot.
 *
 * Each commit is a promise: the sheet stays open until it settles, and a
 * refusal (a name in use, a folder `Projects/` already has) is said in the
 * sheet.
 */
export function ProjectDialog(
  props: {
    onOpenChange: (open: boolean) => void;
    open: boolean;
    /** Every other project's name, none of which this one can take. */
    otherNames: readonly string[];
  } & (
    | {
        mode: "create";
        /** The name it starts with: what was typed where it was asked for. */
        name?: string;
        onCreate: (project: ProjectChoice) => Promise<unknown>;
        /** The icons projects already wear, so a new project does not repeat one. */
        taken?: readonly string[];
      }
    | {
        mode: "edit";
        onChange: (edits: Partial<ProjectChoice>) => Promise<unknown>;
        /** Asked for from the foot; the dialog closes with it. */
        onDelete: () => void;
        /** Opens its instructions file, made empty first where it has none, once the dialog has closed. */
        onInstructions: () => void;
        project: EditedProject;
      }
  ),
) {
  const { onOpenChange, open, otherNames } = props;
  if (props.mode === "create") {
    const { name = "", onCreate, taken = [] } = props;
    return (
      <Dialog onOpenChange={onOpenChange} open={open}>
        <ProjectForm
          action="Create"
          description="Filing chats under a project makes them easier to find later."
          failure="Couldn’t create the project"
          initial={{
            color: starterColor(taken),
            emoji: "",
            folders: [],
            icon: starterIcon(taken),
            name,
          }}
          onCommit={(chosen) => onCreate(chosen)}
          onOpenChange={onOpenChange}
          open={open}
          otherNames={otherNames}
          title="New project"
        />
      </Dialog>
    );
  }
  const { onChange, onDelete, onInstructions, project } = props;
  // The color it is drawn in everywhere else, its name's where it has none
  // of its own, so the sheet shows that one and keeps it unless changed.
  const color = projectColor(project);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {/* Keyed by the project so opening a different one re-seeds the fields
        rather than showing the last project's name. */}
      <ProjectForm
        action="Save"
        description="Changes apply to every chat filed under this project."
        editing={{ onDelete, onInstructions, project }}
        failure="Couldn’t change the project"
        initial={{
          color,
          emoji: project.emoji ?? "",
          folders: project.folders ?? [],
          icon: project.icon ?? "",
          name: project.name,
        }}
        key={project.id}
        onCommit={(chosen, opened) =>
          onChange({
            ...(chosen.color === opened.color ? {} : { color: chosen.color }),
            ...(chosen.emoji === opened.emoji ? {} : { emoji: chosen.emoji }),
            ...(chosen.folder === undefined ? {} : { folder: chosen.folder }),
            ...(samePaths(chosen.folders, opened.folders)
              ? {}
              : { folders: chosen.folders }),
            ...(chosen.icon === opened.icon ? {} : { icon: chosen.icon }),
            ...(chosen.name === opened.name ? {} : { name: chosen.name }),
          })
        }
        onOpenChange={onOpenChange}
        open={open}
        otherNames={otherNames}
        title="Edit project"
      />
    </Dialog>
  );
}

/**
 * Why a name cannot be a project's, said under the field, or nothing: a new
 * project's folder may be named for it, so it cannot hold what a folder name
 * cannot, and no two projects share one. The workspace checks the same again.
 */
function nameProblem(name: string, otherNames: readonly string[]) {
  const trimmed = name.trim();
  if (NOT_IN_A_FOLDER_NAME.test(trimmed)) {
    return `A project name can’t contain any of: < > : " / \\ | ? *`;
  }
  if (trimmed.startsWith(".") || trimmed.endsWith(".")) {
    return "A project name can’t start or end with a period";
  }
  const taken = otherNames.find(
    (other) => other.toLowerCase() === trimmed.toLowerCase(),
  );
  return taken ? `There is already a project called “${taken}”` : undefined;
}

/** Whether two folder lists name the same paths in the same order. */
function samePaths(a: ProjectFolder[], b: ProjectFolder[]) {
  return (
    a.length === b.length &&
    a.every((folder, index) => folder.path === b[index]?.path)
  );
}

/** A folder from the system's own picker, or nothing when the person cancels. */
export async function pickFolder(
  buttonLabel: string,
): Promise<string | undefined> {
  const picked = await rpcClient.utils.showFolderPicker
    .call({ buttonLabel })
    .catch((error: unknown) => {
      toast.error("Couldn’t open the folder picker", { cause: error });
      return null;
    });
  return picked?.path;
}

/** A section's small heading over what it shows. */
function SectionHead({ children }: { children: ReactNode }) {
  return (
    <p className="pb-2 text-xs font-medium text-muted-foreground">{children}</p>
  );
}

/**
 * One of the two folder choices: a card of its own, which takes a stronger
 * edge and a faint fill while its radio is the one picked, all of it neutral.
 */
const FOLDER_CHOICE =
  "flex min-w-0 cursor-default items-start gap-3 rounded-xl border p-3 short:py-2 not-has-data-[state=checked]:hover:bg-foreground/2 has-data-[state=checked]:border-foreground/20 has-data-[state=checked]:bg-foreground/3 dark:has-data-[state=checked]:border-foreground/25 dark:has-data-[state=checked]:bg-foreground/5";

/**
 * A new project's folder: a new one in `Projects/` in the Instrument folder,
 * named for the project, or one already on the computer, which the app
 * writes nothing into.
 */
function NewProjectFolder({
  folder,
  name,
  onChange,
}: {
  /** The folder the person picked; unset for a new one. */
  folder: string | undefined;
  name: string;
  onChange: (folder: string | undefined) => void;
}) {
  const outputFolder = useOutputFolder();
  // Remembered past a switch back to a new folder, so switching again
  // does not ask for it a second time.
  const [picked, setPicked] = useState(folder);
  const choose = async () => {
    const path = await pickFolder("Choose");
    if (path !== undefined) {
      setPicked(path);
      onChange(path);
    }
  };
  const suggested =
    outputFolder === undefined
      ? undefined
      : joinHostPath(outputFolder, PROJECTS_FOLDER_NAME, name.trim() || "…");
  return (
    <div className="min-w-0">
      <SectionHead>Folder</SectionHead>
      <RadioGroup
        aria-label="Folder"
        className="gap-2"
        onValueChange={(value) => {
          if (value === "new") {
            onChange(undefined);
          } else if (picked === undefined) {
            void choose();
          } else {
            onChange(picked);
          }
        }}
        value={folder === undefined ? "new" : "existing"}
      >
        <label className={FOLDER_CHOICE}>
          <RadioGroupItem className="mt-0.5" value="new" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">New folder</span>
            {suggested !== undefined && (
              <FolderTrail
                className="text-xs text-muted-foreground"
                lastHasMenu={false}
                path={suggested}
              />
            )}
          </span>
        </label>
        <label className={FOLDER_CHOICE}>
          <RadioGroupItem className="mt-0.5" value="existing" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">Use an existing folder</span>
            {picked === undefined ? (
              <span className="text-xs text-muted-foreground">
                An AGENTS.md file in the folder is used as project instructions.
              </span>
            ) : (
              <FolderTrail
                className="text-xs text-muted-foreground"
                lastHasMenu={false}
                path={picked}
              />
            )}
          </span>
          <Button
            onClick={(event) => {
              // The button sits in the row's label, which would pick the
              // row as well.
              event.preventDefault();
              void choose();
            }}
            size="sm"
            variant="outline"
          >
            Choose…
          </Button>
        </label>
      </RadioGroup>
    </div>
  );
}

/**
 * A project's own folder on this computer, with the way into it once the
 * dialog has closed; where it is not here, what is known of where it was,
 * and Locate… to pick it.
 */
function OwnFolder({
  folder,
  hints,
  located,
  missing,
  onLocate,
}: {
  folder: string | undefined;
  hints: EditedProject["hints"];
  /** A folder Locate… picked, which Save makes its own. */
  located: string | undefined;
  missing: boolean;
  onLocate: (path: string) => void;
}) {
  const closeDialog = useCloseDialog();
  const locate = async () => {
    const path = await pickFolder("Locate");
    if (path !== undefined) {
      onLocate(path);
    }
  };
  const shown = located ?? folder;
  if (shown !== undefined && (located !== undefined || !missing)) {
    const open = () => {
      closeDialog(() => {
        void showInFolder(shown, { kind: "folder" });
      });
    };
    return (
      <div className="min-w-0">
        <SectionHead>Folder</SectionHead>
        <div className="overflow-hidden rounded-xl border">
          <FolderRow
            className="gap-1 py-2 pr-2 pl-1"
            end={
              <Button onClick={open} size="sm" variant="ghost">
                {showInFolderLabel()}
              </Button>
            }
            onOpen={open}
            path={shown}
          />
        </div>
      </div>
    );
  }
  const was =
    hints?.shownPath === undefined ? hints?.folderName : `~/${hints.shownPath}`;
  const where = folder ?? (was === undefined ? undefined : `Was at ${was}`);
  return (
    <div className="min-w-0">
      <SectionHead>Folder</SectionHead>
      <div className="flex min-w-0 items-center gap-3 rounded-xl border p-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm">
            {missing ? "Folder not found" : "Not on this computer"}
          </span>
          {where !== undefined &&
            (folder === undefined ? (
              <span className="truncate text-xs text-muted-foreground">
                {where}
              </span>
            ) : (
              <FolderTrail
                className="text-xs text-muted-foreground"
                lastHasMenu={false}
                path={folder}
              />
            ))}
        </span>
        <Button
          onClick={() => {
            void locate();
          }}
          size="sm"
          variant="outline"
        >
          Locate…
        </Button>
      </div>
    </div>
  );
}

/**
 * The project's instructions as a file in its folder: its `AGENTS.md` (or
 * `CLAUDE.md`) opened in a tab of its own, or an empty `AGENTS.md` made and
 * opened where it has neither.
 */
function InstructionsFile({
  file,
  onOpen,
}: {
  /** The file's name, where the folder has one. */
  file: string | undefined;
  onOpen: () => void;
}) {
  const closeDialog = useCloseDialog();
  return (
    <div className="min-w-0">
      <SectionHead>Instructions</SectionHead>
      <div className="flex min-w-0 items-center gap-3 rounded-xl border p-3">
        <span className="min-w-0 flex-1 truncate text-sm">
          {file === undefined ? (
            <span className="text-muted-foreground">No instructions yet</span>
          ) : (
            <code className="font-mono text-xs">{file}</code>
          )}
        </span>
        <Button
          onClick={() => {
            closeDialog(onOpen);
          }}
          size="sm"
          variant="outline"
        >
          {file === undefined ? "Create instructions" : "Edit instructions"}
        </Button>
      </div>
    </div>
  );
}

/**
 * The folders the work under a project uses besides its own: each one's
 * place, a way to take it off, and a way to add another from the system's own
 * picker. Every chat filed under the project reaches them.
 */
function OtherFolders({
  folders,
  onChange,
}: {
  folders: ProjectFolder[];
  onChange: (folders: ProjectFolder[]) => void;
}) {
  const closeDialog = useCloseDialog();
  const remove = (folder: ProjectFolder) => {
    onChange(folders.filter((entry) => entry !== folder));
  };
  const add = async () => {
    const path = await pickFolder("Add");
    if (path !== undefined && !folders.some((folder) => folder.path === path)) {
      onChange([...folders, { path }]);
    }
  };
  return (
    // min-w-0 so a long path truncates inside the dialog rather than
    // widening the column it sits in.
    <div className="min-w-0">
      <SectionHead>Other folders</SectionHead>
      <ul className="overflow-hidden rounded-xl border">
        {folders.map((folder) => (
          <li className="border-b" key={folder.path}>
            <FolderRow
              className="gap-1 py-1.5 pr-1.5 pl-1"
              end={
                <button
                  aria-label={`Remove ${shownName(folder.path)}`}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                  onClick={() => {
                    remove(folder);
                  }}
                  type="button"
                >
                  <MinusCircleIcon className="size-4" />
                </button>
              }
              menu={[
                {
                  icon: <MinusCircleIcon className="size-4" />,
                  label: "Remove",
                  onSelect: () => {
                    remove(folder);
                  },
                },
              ]}
              onOpen={() => {
                closeDialog(() => {
                  void showInFolder(folder.path, { kind: "folder" });
                });
              }}
              path={folder.path}
            />
          </li>
        ))}
        <li>
          <button
            className="flex h-10 w-full items-center gap-2 px-3 text-sm text-muted-foreground hover:bg-muted/50 hover:text-foreground"
            onClick={() => {
              void add();
            }}
            type="button"
          >
            <PlusIcon className="size-3.5" />
            Add folder…
          </button>
        </li>
      </ul>
    </div>
  );
}

/** The form's fields and how it stands, as one value, so an opening starts all of it over. */
type ProjectFormState = ProjectChoice & {
  /** What the last commit was refused with, said in the sheet. */
  failed?: string;
  isPicking: boolean;
  /** A commit is in flight, or has gone through and the sheet is closing. */
  isSaving: boolean;
  /**
   * What the fields opened with, which says what the person changed. The
   * project itself can change under an open sheet, from another window, a
   * chat or another computer.
   */
  opened: ProjectChoice;
};

function startForm(initial: ProjectChoice): ProjectFormState {
  return { ...initial, isPicking: false, isSaving: false, opened: initial };
}

/**
 * The fields, which start over from `initial` each time the dialog opens: the
 * form stays mounted through the dialog's close, so what was typed into it
 * last time would otherwise be waiting at the next opening.
 */
function ProjectForm({
  action,
  description,
  editing,
  failure,
  initial,
  onCommit,
  onOpenChange,
  open,
  otherNames,
  title,
}: {
  action: string;
  description: string;
  /** The project being changed, with what its sheet offers besides its fields. */
  editing?: {
    onDelete: () => void;
    onInstructions: () => void;
    project: EditedProject;
  };
  /** What the sheet says when a commit fails for a reason it has no words for. */
  failure: string;
  initial: ProjectChoice;
  onCommit: (project: ProjectChoice, opened: ProjectChoice) => Promise<unknown>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  otherNames: readonly string[];
  title: string;
}) {
  const [form, setForm] = useState(() => startForm(initial));
  const { color, emoji, failed, folder, folders, icon, isPicking, isSaving } =
    form;
  const { name, opened } = form;
  const edit = (change: Partial<ProjectFormState>) => {
    setForm((current) => ({ ...current, failed: undefined, ...change }));
  };
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(startForm(initial));
    }
  }
  const nameField = useRef<HTMLInputElement>(null);

  // Judged only while open and not yet saved: the project it just made joins
  // the names in use as the dialog animates out, and would be named as taken
  // by itself.
  const problem = open && !isSaving ? nameProblem(name, otherNames) : undefined;
  const commit = () => {
    // A second Enter while the dialog saves or closes would make the
    // project again.
    if (isSaving || !open) {
      return;
    }
    const trimmed = name.trim();
    if (!trimmed || problem) {
      return;
    }
    edit({ isSaving: true });
    onCommit(
      {
        color,
        emoji,
        ...(folder === undefined ? {} : { folder }),
        folders,
        icon,
        name: trimmed,
      },
      opened,
    ).then(
      () => {
        onOpenChange(false);
      },
      (error: unknown) => {
        setForm((current) => ({
          ...current,
          failed: spokenMessage(error, ["BAD_REQUEST"]) ?? failure,
          isSaving: false,
        }));
      },
    );
  };

  const isEdited =
    color !== opened.color ||
    emoji !== opened.emoji ||
    folder !== opened.folder ||
    icon !== opened.icon ||
    name !== opened.name ||
    !samePaths(folders, opened.folders);
  const project = editing?.project;
  const instructionsFile =
    project?.instructionsPath === undefined
      ? undefined
      : shownName(project.instructionsPath);

  return (
    <DialogContent
      // One step of 24px under the title and between sections, three times
      // the 8px from a section's label to what it heads, and 32px over the
      // buttons, so each group reads as one and the answer stands apart;
      // 16px in a short window, where the folder choices would be cut off.
      className="gap-6 short:gap-4 short:pt-5 short:pb-4 short:[&>[data-slot=dialog-close]]:top-3.5"
      edits={isEdited ? "unsaved" : undefined}
      maxWidth="32rem"
      // The name is what the dialog is for, so the caret starts in it, with
      // the name selected so typing replaces it; the dialog would otherwise
      // put focus on the first control, which is the mark.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        nameField.current?.focus();
        nameField.current?.select();
      }}
    >
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      <DialogBody className="flex flex-col gap-6 short:gap-4">
        <div className="flex items-start gap-3">
          <ProjectMarkPicker
            color={color}
            context={name}
            emoji={emoji || undefined}
            icon={icon || undefined}
            onEmoji={(picked) => {
              edit({ emoji: picked, icon: "" });
            }}
            onIcon={(picked) => {
              edit({ emoji: "", icon: picked });
            }}
            onOpenChange={(next) => {
              edit({ isPicking: next });
            }}
            open={isPicking}
          >
            <button
              aria-label="Choose a mark"
              className="group/mark relative w-fit shrink-0 rounded-xl"
              type="button"
            >
              <ProjectMark
                // A changed mark fades in where it stands.
                className="size-11 animate-in rounded-xl text-[22px] duration-300 fade-in-0 zoom-in-90 group-hover/mark:opacity-80"
                key={icon || emoji}
                project={{ color, emoji, icon, name }}
                size="lg"
              />
              {/* A solid chip with a gap of the dialog's own color around it,
                so it sits on the mark's corner without an outline. */}
              <span className="absolute -right-1 -bottom-1 grid size-5.5 place-items-center rounded-full bg-gray-200 text-foreground/70 ring-2 ring-background dark:bg-gray-700">
                <PencilSimpleIcon className="size-3" />
              </span>
            </button>
          </ProjectMarkPicker>
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Name"
              className="h-11 text-base font-medium placeholder:font-normal placeholder:text-muted-foreground/60 md:text-base"
              maxLength={PROJECT_NAME_MAX}
              onChange={(event) => {
                edit({ name: event.target.value });
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) {
                  return;
                }
                if (event.key === "Enter") {
                  commit();
                }
              }}
              placeholder="Project name"
              ref={nameField}
              value={name}
            />
            {(problem ?? failed) !== undefined && (
              <p className="pt-2 text-xs text-destructive" role="alert">
                {problem ?? failed}
              </p>
            )}
          </div>
        </div>
        <div>
          <SectionHead>Color</SectionHead>
          <ColorRow
            onPick={(next) => {
              edit({ color: next });
            }}
            value={color}
          />
        </div>
        {project === undefined ? (
          <NewProjectFolder
            folder={folder}
            name={name}
            onChange={(next) => {
              // A folder of the person's names a nameless project.
              const named =
                name.trim() === "" && next !== undefined
                  ? shownName(next).slice(0, PROJECT_NAME_MAX)
                  : name;
              edit({ folder: next, name: named });
            }}
          />
        ) : (
          <>
            <OwnFolder
              folder={project.folder}
              hints={project.hints}
              located={folder}
              missing={project.missing === true}
              onLocate={(next) => {
                edit({ folder: next });
              }}
            />
            {project.folder !== undefined &&
              project.missing !== true &&
              folder === undefined && (
                <InstructionsFile
                  file={instructionsFile}
                  onOpen={editing?.onInstructions ?? (() => undefined)}
                />
              )}
            <OtherFolders
              folders={folders}
              onChange={(next) => {
                edit({ folders: next });
              }}
            />
          </>
        )}
      </DialogBody>
      <DialogFooter className="items-center pt-2 sm:justify-between">
        <div>
          {editing && (
            <Button
              className="-ml-3 text-destructive hover:text-destructive"
              onClick={() => {
                editing.onDelete();
                onOpenChange(false);
              }}
              variant="ghost"
            >
              Delete project…
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <CancelButton
            onClick={() => {
              onOpenChange(false);
            }}
            variant="ghost-muted"
          >
            Cancel
          </CancelButton>
          <DefaultButton
            disabled={!name.trim() || problem !== undefined || isSaving}
            onClick={commit}
          >
            {action}
          </DefaultButton>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}
