import { PROJECTS_FOLDER_NAME } from "../../constants";

/**
 * A folder in `Projects/`, its spaces escaped or not, where a path goes on
 * from it or ends. What an iPhone saves from Apple Health has a mark of its
 * own (`readsHealth`), which stands for the project it is in.
 */
const IN_PROJECTS = new RegExp(
  String.raw`(?:^|[/\s"'=])${PROJECTS_FOLDER_NAME}/((?:\\.|[^/"'\n;|&<>\\])+)(?=[/"'\n;|&<>]|$)(?!/Apple\\? Health(?:[/"'\s]|$))`,
  "g",
);

/**
 * The projects whose folders a command or a path names, by folder name. One
 * with a space after it and nothing else to end it, as an unquoted path
 * before an option has, is read with what follows and so matches no project.
 */
export function projectFoldersIn(text: string): string[] {
  const names = [...text.matchAll(IN_PROJECTS)].map(([, name = ""]) =>
    name.replaceAll(/\\(.)/g, "$1").trim(),
  );
  return [...new Set(names.filter((name) => name !== ""))];
}
