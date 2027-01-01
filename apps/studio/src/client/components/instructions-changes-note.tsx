import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { useEditWorkspaceInstructions } from "@/client/hooks/use-edit-workspace-instructions";
import { rpcClient } from "@/client/rpc/client";
import { type InstructionsChange } from "@instrument-org/workspace/client";
import { FileTextIcon } from "@phosphor-icons/react/FileText";
import { useQuery } from "@tanstack/react-query";

import { ChangeCard, ChangeRow, OneChangeCard } from "./change-card";
import { ProjectLineMark, ProjectMark } from "./window/project-mark";

/**
 * What changed in the instructions the agent reads, as a card under the
 * message that brought the change to it: one place heads the card, and
 * several are a row each under a heading. A change made in
 * a project or in `AGENTS.md` reaches a chat only with its next message,
 * and this is where the person sees that it did. One the chat made itself
 * is under its own reply instead (`SetupChangesNote`). There is no Undo:
 * the change was made somewhere else.
 */
export function InstructionsChangesNote({
  changes,
}: {
  changes: readonly InstructionsChange[];
}) {
  const { data: projects = [] } = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const editInstructions = useEditWorkspaceInstructions();
  const places = changes.map((change) => {
    if (change.kind === "workspace") {
      return {
        key: "workspace",
        lines: [
          {
            key: "said",
            words: change.instructions === "updated" ? "Updated" : "Cleared",
          },
        ],
        name: "Instructions for every chat",
        onOpen:
          editInstructions &&
          (() => {
            void editInstructions();
          }),
        project: undefined,
      };
    }
    const known = projects.find(
      (each) =>
        !each.retired &&
        (change.project.id === undefined
          ? each.name === change.project.name
          : each.id === change.project.id),
    );
    return {
      key: `${change.kind}:${change.project.name}`,
      lines: projectLines(change).map((words) => ({ key: words, words })),
      name: known?.name ?? change.project.name,
      onOpen:
        known &&
        (() => {
          openProjectDetails(known.id);
        }),
      project: known ?? change.project,
    };
  });
  const [only] = places;
  return (
    <div className="flex flex-col items-end">
      {places.length === 1 && only ? (
        <OneChangeCard
          icon={
            only.project ? (
              <ProjectMark
                className="size-5 rounded-md"
                project={only.project}
              />
            ) : (
              <FileTextIcon className="size-4.5" />
            )
          }
          lines={only.lines}
          name={only.name}
          {...(only.onOpen && { onOpen: only.onOpen })}
          slot="instructions-changes"
        />
      ) : (
        <ChangeCard
          heading={headingOf(changes)}
          icon={FileTextIcon}
          slot="instructions-changes"
        >
          {places.map(({ key, lines, name, onOpen, project }) => (
            <ChangeRow
              key={key}
              {...(project && { lead: <ProjectLineMark project={project} /> })}
              lines={lines}
              name={name}
              {...(onOpen && { onOpen })}
            />
          ))}
        </ChangeCard>
      )}
    </div>
  );
}

/**
 * Names what changed in several places, which is the instructions for every
 * chat and the chat's project. A chat moved between projects, or a project's
 * folders, is a change to the project and not to anyone's instructions.
 */
function headingOf(changes: readonly InstructionsChange[]): string {
  return changes.every((change) => "instructions" in change)
    ? `Changed ${changes.length.toString()} instructions`
    : "Changed instructions and project";
}

/** What changed for one project, a line each: "Instructions updated", "1 folder added". */
function projectLines(
  change: Exclude<InstructionsChange, { kind: "workspace" }>,
): string[] {
  switch (change.kind) {
    case "filed": {
      return ["Chat added to this project"];
    }
    case "unfiled": {
      return ["Chat removed from this project"];
    }
    case "project": {
      return [
        ...(change.instructions
          ? [
              change.instructions === "updated"
                ? "Instructions updated"
                : "Instructions cleared",
            ]
          : []),
        ...(change.foldersAdded > 0
          ? [`${folders(change.foldersAdded)} added`]
          : []),
        ...(change.foldersRemoved > 0
          ? [`${folders(change.foldersRemoved)} removed`]
          : []),
      ];
    }
  }
}

function folders(count: number): string {
  return count === 1 ? "1 folder" : `${count.toString()} folders`;
}
