import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type ProjectToDelete } from "@/client/components/window/use-delete-project";

/**
 * The project whose Delete Project… sheet is up (`null` when none).
 * `<DeleteProjectModal />` at the window root reads it; `useDeleteProject`
 * opens it.
 */
export const deleteProjectModalAtom = studioModalAtom<{
  project: ProjectToDelete;
}>();
