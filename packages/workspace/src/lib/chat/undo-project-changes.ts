import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type ChangedProject, wasCreated } from "../project-change-words";
import {
  listProjects,
  type Project,
  type ProjectChange,
  ProjectNameError,
  updateProject,
} from "./projects";

type ProjectFieldChange = SessionMessageDataPart.ProjectFieldChange;

/** Whether a project still has what the change set, as its file has it now. */
function stillStands(project: Project, field: ProjectFieldChange): boolean {
  switch (field.field) {
    case "name": {
      return project.name === field.after;
    }
    case "retired": {
      return Boolean(project.retired) === field.after;
    }
    case "about":
    case "color":
    case "emoji":
    case "icon": {
      return (project[field.field] ?? null) === field.after;
    }
  }
}

/** The change that puts one field back as it was before the turn. */
function putBack(field: ProjectFieldChange): ProjectChange {
  switch (field.field) {
    case "name": {
      return { name: field.before };
    }
    case "retired": {
      return { retired: field.before };
    }
    // Empty takes the field away, which is how it was when it had none.
    case "about": {
      return { about: field.before ?? "" };
    }
    case "color": {
      return { color: field.before ?? "" };
    }
    case "emoji": {
      return { emoji: field.before ?? "" };
    }
    case "icon": {
      return { icon: field.before ?? "" };
    }
  }
}

/**
 * Puts back what a turn's commands changed about each project, field by
 * field, where the project still has what the turn set: one the person has
 * changed since is theirs, and stays. A project the turn made is retired.
 * A project is found by its id, or
 * where none was recorded by the name the turn left it with. Answers how
 * many fields went back and how many stayed.
 */
export async function undoProjectChanges(
  changes: readonly ChangedProject[],
): Promise<{
  skipped: number;
  undone: number;
  /** The projects a field of which went back, by the names they have now. */
  undoneNames: string[];
}> {
  const projects = await listProjects();
  let undone = 0;
  let skipped = 0;
  const undoneNames: string[] = [];
  for (const changed of changes) {
    const { fields, name, project: looks } = changed;
    const project = projects.find((each) =>
      looks ? each.id === looks.id : each.name === name,
    );
    // A project the turn made is retired, as the app deletes one, which
    // keeps its folder and the chats filed under it since.
    if (wasCreated(changed)) {
      if (project && !project.retired) {
        await updateProject(project.id, { retired: true });
        undone += 1;
        undoneNames.push(name);
      } else {
        skipped += 1;
      }
      continue;
    }
    const standing = project
      ? fields.filter((field) => stillStands(project, field))
      : [];
    skipped += fields.length - standing.length;
    if (!project || standing.length === 0) {
      continue;
    }
    const change = standing.reduce<ProjectChange>(
      (sum, field) => ({ ...sum, ...putBack(field) }),
      {},
    );
    try {
      await updateProject(project.id, change);
      undone += standing.length;
      undoneNames.push(change.name ?? project.name);
    } catch (error) {
      // A project made since under the old name keeps it, and the rest of
      // this project's fields go back without the rename.
      if (!(error instanceof ProjectNameError) || change.name === undefined) {
        throw error;
      }
      const { name: _name, ...rest } = change;
      await updateProject(project.id, rest);
      undone += standing.length - 1;
      skipped += 1;
      if (standing.length > 1) {
        undoneNames.push(project.name);
      }
    }
  }
  return { skipped, undone, undoneNames };
}
