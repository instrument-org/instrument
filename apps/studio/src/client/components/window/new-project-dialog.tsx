import { pickNewChatProjectAtom } from "@/client/drafts/new-chat-box";
import { updateDraftAtom } from "@/client/drafts/store";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";
import { useSetAtom, useStore } from "jotai";
import { ProjectDialog } from "./project-dialog";
import { type useSetChatProject } from "./use-set-chat-project";
import { projectWellsAtom } from "./project-wells";
import { projectWellCommand } from "@/shared/project-wells";

/**
 * The new-project dialog, asked for from a chat's menu or a draft's, with
 * what was typed in the picker: the project it makes files that chat or
 * that draft.
 */
export type NewProject = {
  /** The chat it files; without one, the chat the window's tab has open. */
  chatId?: ChatId;
  draftId?: string;
  name?: string;
  /** The tab whose new chat it files, which may have no draft yet. */
  newChatTabId?: string;
  /** Whether it is pinned to the sidebar as it lands, as one made from there is. */
  pins?: boolean;
};

export function NewProjectDialog({
  chatTitles,
  chatUp,
  newProject,
  projects,
  refetchProjects,
  setChatProject,
  setNewProject,
}: {
  chatTitles: Map<ChatId, string>;
  chatUp: ChatId | undefined;
  newProject: NewProject | undefined;
  projects: RPCOutput["workspace"]["projects"]["list"];
  refetchProjects: () => Promise<unknown>;
  setChatProject: ReturnType<typeof useSetChatProject>;
  setNewProject: (newProject: NewProject | undefined) => void;
}) {
  const store = useStore();
  const updateDraft = useSetAtom(updateDraftAtom);
  // A refusal is said in the New Project sheet, which stays open for it.
  const createProject = useMutation(
    rpcClient.workspace.projects.create.mutationOptions({
      onSuccess: () => void refetchProjects(),
    }),
  );
  // The chat a new project is asked for from: filed under it as it lands.
  // One made from the sidebar is for no chat.
  const projectFor =
    newProject?.pins === true || newProject?.newChatTabId !== undefined
      ? undefined
      : (newProject?.chatId ?? chatUp);
  return (
    <ProjectDialog
      mode="create"
      {...(newProject?.name ? { name: newProject.name } : {})}
      onCreate={async (project) => {
        const forDraft = newProject?.draftId;
        const filedOn =
          forDraft === undefined &&
          projectFor !== undefined &&
          chatTitles.has(projectFor)
            ? projectFor
            : undefined;
        const created = await createProject.mutateAsync(project);
        if (newProject?.newChatTabId !== undefined) {
          store.set(pickNewChatProjectAtom, {
            projectId: created.id,
            tabId: newProject.newChatTabId,
          });
        }
        if (forDraft !== undefined) {
          updateDraft({
            id: forDraft,
            update: (draft) => ({
              ...draft,
              projectId: created.id,
            }),
          });
        }
        if (filedOn) {
          setChatProject(filedOn, created.id);
        }
        if (newProject?.pins === true) {
          store.set(
            projectWellsAtom,
            projectWellCommand("pin", { id: created.id }),
          );
        }
      }}
      onOpenChange={(open) => {
        if (!open) {
          setNewProject(undefined);
        }
      }}
      open={newProject !== undefined}
      // A retired project's name brings it back, so only the ones in
      // use are names a new project cannot take.
      otherNames={projects.flatMap((project) =>
        project.retired ? [] : [project.name],
      )}
      taken={projects.flatMap((project) =>
        project.icon ? [project.icon] : [],
      )}
    />
  );
}
