import path from "node:path";

/** A project as far as its folders on this computer go. */
interface ProjectFolders {
  folder?: string | undefined;
  folders?: readonly { path: string }[] | undefined;
  id: string;
  retired?: boolean | undefined;
}

/** What a project's folder is judged on before Delete Project moves it to the Trash. */
export interface ProjectFolderFacts {
  isFolder: (at: string) => Promise<boolean>;
  /** Why the app leaves a folder where it is, or undefined when it may go. */
  keptInPlace: (at: string) => Promise<string | undefined>;
  /** A path spelled the way its volume compares names, so two spellings of one folder match. */
  key: (at: string) => string;
  /** Every project, retired ones included. */
  projects: readonly ProjectFolders[];
}

/**
 * The primary folder Delete Project may move to the Trash with the project,
 * or why it may not: no such project, no folder for it on this computer or
 * none there on disk, a folder another project in use has as one of its
 * own or inside it, or one the app leaves where it is (`keptInPlace`). The
 * project itself may be retired already, since Delete retires it first.
 */
export async function judgeProjectFolder(
  projectId: string,
  facts: ProjectFolderFacts,
): Promise<{ folder: string } | { refused: string }> {
  const project = facts.projects.find((each) => each.id === projectId);
  if (project === undefined) {
    return { refused: "That project isn’t there any more." };
  }
  const { folder } = project;
  if (folder === undefined || !(await facts.isFolder(folder))) {
    return { refused: "The project’s folder isn’t on this computer." };
  }
  const key = facts.key(folder);
  const shared = facts.projects.some(
    (other) =>
      other.id !== projectId &&
      other.retired !== true &&
      [other.folder, ...(other.folders ?? []).map((each) => each.path)].some(
        (each) => each !== undefined && isAtOrInside(facts.key(each), key),
      ),
  );
  if (shared) {
    return { refused: "Another project uses this folder." };
  }
  const kept = await facts.keptInPlace(folder);
  return kept === undefined ? { folder } : { refused: kept };
}

/** Whether `at` is `folder` or somewhere inside it, both spelled as keys. */
function isAtOrInside(at: string, folder: string) {
  const parent = folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`;
  return at === folder || at.startsWith(parent);
}
