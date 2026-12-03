import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type Project } from "@/client/components/window/chats";

/**
 * The project whose Delete Project… sheet is up (`null` when none).
 * `<DeleteProjectModal />` at the window root reads it; `useDeleteProject`
 * opens it.
 */
export const deleteProjectModalAtom = studioModalAtom<{
  project: Pick<Project, "id" | "name">;
}>();
