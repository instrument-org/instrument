import {
  aboutFile,
  fileLine,
  GlyphLead,
} from "@/client/components/toast-leads";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { FolderRow } from "@/client/components/folder-row";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRowIcon,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { SkillList } from "@/client/components/skills/skill-list";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { dropdownMenuComponents } from "@/client/components/ui/menu-components";
import { LinkRowItems } from "@/client/components/window/place-items";
import {
  type OpenDestination,
  useGesturesFor,
  useShowOpenMenu,
} from "@/client/hooks/use-open-target";
import { isProvidedSource } from "@/client/lib/skill-source";
import { fileHref } from "@/shared/computer-href";
import { copyableOfAddress, fileAddressOf } from "@/shared/bookmark-address";
import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  fileRowWords,
  showInFolder,
  showInFolderLabel,
} from "@/client/lib/show-in-files";
import { ShowInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { joinHostPath } from "@/shared/window/host-path";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import { SKILLS_FOLDER_NAME } from "@instrument-org/workspace/client";
import { folderHref } from "@/shared/computer-href";
import { useViewerList } from "@/client/hooks/use-viewers";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";
import { NEW_SKILL_ASK } from "@/client/lib/new-skill-ask";
import { viewerPageHref } from "@/client/components/extension-viewer";
import { skillMentionToken } from "@instrument-org/shared/skill-mention";
import { toast } from "@/client/lib/toast";
import { refreshSkills } from "@/client/hooks/use-refresh-skills-on-change";
import { osConventions } from "@/client/lib/utils";
import {
  toastWithUndo,
  withdrawUndoOffer,
} from "@/client/components/window/undo-offers";

type Skill = RPCOutput["workspace"]["skill"]["list"][number];

/**
 * The skills a task can load, the person's own first. A skill is a folder,
 * so a row of one the app doesn't ship opens that folder in Files, where it
 * can be read, changed, or handed to a chat.
 * Making a skill is an ask like any other: it opens a draft with the start
 * of the sentence in it.
 */
export function SkillsSection() {
  const ask = useAsk();
  const rowsOf = useSkillRows();
  const showOpenMenu = useShowOpenMenu();
  const appWindow = useContext(WindowContext);
  const workspaceFolder = useWorkspaceFolder();
  const viewerPageOf = useViewerPageOf(workspaceFolder);
  const newSkill = ask
    ? () => {
        ask(NEW_SKILL_ASK);
      }
    : undefined;
  return (
    <SettingsPageBody>
      <SettingsPageHead
        actions={
          newSkill ? (
            <Button
              onClick={newSkill}
              size="sm"
              {...settingAnchor("new-skill")}
            >
              <PlusIcon />
              New skill
            </Button>
          ) : null
        }
        title="Skills"
      >
        Skills are instructions for work you do often. Type / in a chat to use
        one.
      </SettingsPageHead>
      <SkillList
        empty={
          <NoSkills
            onNewSkill={newSkill}
            skillsFolder={
              workspaceFolder === undefined
                ? undefined
                : joinHostPath(workspaceFolder, SKILLS_FOLDER_NAME)
            }
          />
        }
        menu={(skill) =>
          isProvidedSource(skill.source) ? null : (
            <SkillMenu rows={rowsOf(skill)} skill={skill} />
          )
        }
        notices={
          <>
            <BrokenSkills ask={ask} />
            <SkippedSkillFolders />
          </>
        }
        onContextMenu={(skill, event) => {
          if (isProvidedSource(skill.source)) {
            return;
          }
          event.preventDefault();
          showOpenMenu(event, rowsOf(skill));
        }}
        // In the app window, a plain click on the list, which opens the
        // skill's folder across from it (`clickPlaceOf`).
        onOpen={(skill) => {
          // A skill with a viewer beside it opens the viewer's page.
          const viewerPage = viewerPageOf(skill.path);
          if (appWindow) {
            appWindow.openScreen(viewerPage ?? folderHref(skill.path));
          } else {
            void showInFolder(skill.path, { kind: "folder" });
          }
        }}
      />
    </SettingsPageBody>
  );
}

/** Where the person's own skills would be listed while they have none. */
function NoSkills({
  onNewSkill,
  skillsFolder,
}: {
  onNewSkill: (() => void) | undefined;
  skillsFolder: string | undefined;
}) {
  return (
    <SettingsEmpty
      description="Skills you make, or add to your Skills folder, show here."
      title="No skills yet"
    >
      {onNewSkill ? (
        <Button onClick={onNewSkill} size="sm">
          <PlusIcon />
          New skill
        </Button>
      ) : null}
      {skillsFolder === undefined ? null : (
        <Button
          onClick={() => {
            void showInFolder(skillsFolder, { kind: "folder" });
          }}
          size="sm"
        >
          <ShowInFolderIcon kind="folder" />
          {showInFolderLabel()}
        </Button>
      )}
    </SettingsEmpty>
  );
}

// oxlint-disable studio/no-os-words -- a skills folder is skipped this way on macOS alone
/**
 * Skills folders the app leaves unread because they really are in a place
 * macOS guards, such as a `~/.claude/skills` linked into Documents. Load
 * looks inside one, which is when macOS asks, beside the button pressed.
 */
function SkippedSkillFolders() {
  const queryClient = useQueryClient();
  const skipped = useQuery(
    rpcClient.workspace.skill.skippedFolders.queryOptions(),
  );
  const load = useMutation(
    rpcClient.workspace.skill.loadFolder.mutationOptions(),
  );
  if (!skipped.data?.length) {
    return null;
  }
  const loadFolder = async (folder: string) => {
    try {
      const { loaded } = await load.mutateAsync({ folder });
      await refreshSkills(queryClient);
      if (!loaded) {
        toast("Your Mac didn’t let Instrument read the folder", {
          ...aboutFile({ isFolder: true, path: folder }),
          description:
            "You can allow it under Files and Folders in System Settings.",
        });
      }
    } catch (error) {
      toast.error("Couldn’t load the folder", {
        cause: error,
        line: fileLine({ isFolder: true, path: folder }),
      });
    }
  };
  return (
    <SettingsSection
      count={skipped.data.length}
      description="Your Mac requires permission before these skills can load."
      title="Waiting to load"
    >
      <SettingsCard>
        {skipped.data.map(({ folder }) => (
          <FolderRow
            end={
              <Button
                disabled={load.isPending}
                onClick={() => {
                  void loadFolder(folder);
                }}
                size="sm"
              >
                Load
              </Button>
            }
            key={folder}
            path={folder}
            variant="settings"
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
// oxlint-enable studio/no-os-words

type BrokenSkill = RPCOutput["workspace"]["skill"]["broken"][number];

/** What is wrong with a skill no chat can load, as a person fixing it reads it. */
const BROKEN_SKILL_PROBLEMS: Record<BrokenSkill["problem"], string> = {
  "no-description": "SKILL.md has no description",
  "no-frontmatter": "SKILL.md doesn’t start with a name and description",
  "no-skill-file": "This folder has no SKILL.md",
  "not-synced": "This folder has no SKILL.md. It may not have synced yet.",
  unparsable: "The header at the top of SKILL.md can’t be read",
  unterminated: "The header at the top of SKILL.md has no closing ---",
};

/**
 * Folders in the workspace's Skills folder that no chat can load, each with
 * what is wrong and a draft asking a chat to fix it. Only here: the agent's
 * list and the composer's menus leave them out.
 */
function BrokenSkills({ ask }: { ask: ((words: string) => void) | undefined }) {
  const broken = useQuery(rpcClient.workspace.skill.broken.queryOptions());
  if (!broken.data?.length) {
    return null;
  }
  return (
    <SettingsSection
      count={broken.data.length}
      description="Chats can’t use these skills until they’re fixed."
      title="Can’t load"
    >
      <SettingsCard>
        {broken.data.map((skill) => (
          <FolderRow
            // At the narrowest the words take the row and Fix in chat goes under them.
            className="@max-sm/app-content:flex-wrap @max-sm/app-content:[&>button]:basis-full"
            end={
              ask ? (
                <Button
                  onClick={() => {
                    ask(fixSkillAsk(skill));
                  }}
                  size="sm"
                >
                  Fix in chat
                </Button>
              ) : null
            }
            key={skill.folder}
            line={BROKEN_SKILL_PROBLEMS[skill.problem]}
            mark={
              <SettingsRowIcon className="bg-warning-500/12 text-warning-700 dark:text-warning-300">
                <WarningIcon />
              </SettingsRowIcon>
            }
            onOpen={() => {
              void showInFolder(skill.folder, { kind: "folder" });
            }}
            path={skill.folder}
            variant="settings"
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

/** The message that asks a chat to fix a skill, naming the skill that knows how one is written. */
function fixSkillAsk(skill: BrokenSkill) {
  return `Use ${skillMentionToken("skill-creator")} to fix the “${skill.name}” skill in Skills. ${BROKEN_SKILL_PROBLEMS[skill.problem]}.`;
}

/**
 * What a skill's ⋯ and its right click have, a folder's rows: opening it in
 * Files here or in a place of the window's own, Copy Path, Show in Files
 * and, for the workspace's own skills, Move to Trash (`useTrashSkill`).
 */
function useSkillRows() {
  const gesturesFor = useGesturesFor();
  const trashSkill = useTrashSkill();
  return (skill: Skill): OpenDestination[] => {
    const words = fileRowWords();
    const copyable = copyableOfAddress(
      fileAddressOf(skill.path, { isFolder: true }),
    );
    return [
      ...gesturesFor({ href: fileHref(skill.path), kind: "screen" })
        .destinations,
      {
        id: "copy",
        label: copyable.label,
        run: () => {
          void navigator.clipboard.writeText(copyable.value);
        },
        startsGroup: true,
      },
      {
        id: "showInFiles",
        label: words.showInFiles,
        run: () => {
          void showInFolder(skill.path, { kind: "folder" });
        },
      },
      ...(skill.editable
        ? [
            {
              id: "trash" as const,
              label: words.trash,
              run: () => {
                void trashSkill(skill);
              },
              startsGroup: true as const,
            },
          ]
        : []),
    ];
  };
}

/**
 * Moves one of the workspace's own skills to the Trash as Files moves a
 * folder there, so the toast's Undo, or ⌘Z in Files, puts it back.
 */
function useTrashSkill() {
  const queryClient = useQueryClient();
  const trash = useMutation(rpcClient.files.trash.mutationOptions());
  const trashName = osConventions().trash;

  const putBack = async (skill: Skill, journalId: string) => {
    try {
      const undone = await rpcClient.files.undo.call({ journalId });
      withdrawUndoOffer(undone.journalId);
    } catch (error) {
      toast.error("Couldn’t put the skill back", {
        cause: error,
        line: skill.title,
      });
    }
    await refreshSkills(queryClient);
  };

  return async (skill: Skill) => {
    let journalId: string | null;
    try {
      ({ journalId } = await trash.mutateAsync({ path: skill.path }));
      await refreshSkills(queryClient);
    } catch (error) {
      toast.error(`Couldn’t move the skill to the ${trashName}`, {
        cause: error,
        line: skill.title,
      });
      return;
    }
    toastWithUndo(
      `Moved to ${trashName}`,
      journalId === null
        ? null
        : {
            journalIds: [journalId],
            undo: () => {
              void putBack(skill, journalId);
            },
          },
      { lead: <GlyphLead icon={CubeIcon} />, line: skill.title },
    );
  };
}

/** The ⋯ on a skill's row, with the rows its right click has. */
function SkillMenu({ rows, skill }: { rows: OpenDestination[]; skill: Skill }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost-muted">
          <DotsThreeIcon className="size-4" weight="bold" />
          <span className="sr-only">{`More for ${skill.title}`}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <LinkRowItems components={dropdownMenuComponents} destinations={rows} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Hands the words to the box beside the tab Settings is in, or to a draft
 * opened there, or `undefined` outside the app window, where there is no
 * draft to open.
 */
function useAsk() {
  const appWindow = useContext(WindowContext);
  const from = useGroupTab()?.id;
  if (!appWindow) {
    return;
  }
  return (words: string) => {
    appWindow.ask(words, { from });
  };
}

/** The page of the viewer beside a skill in the workspace's Skills folder, by the skill's folder, if it has one. */
function useViewerPageOf(workspaceFolder: string | undefined) {
  const viewers = useViewerList()?.viewers;
  return (skillPath: string) => {
    const viewer =
      workspaceFolder === undefined
        ? undefined
        : viewers?.find(
            (each) =>
              joinHostPath(workspaceFolder, SKILLS_FOLDER_NAME, each.id) ===
              skillPath,
          );
    return viewer && viewerPageHref(viewer.id);
  };
}
