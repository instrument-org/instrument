import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { rpcClient, type RPCInput } from "@/client/rpc/client";
import {
  type ChangedProject,
  projectChangeLines,
  projectChangesHeading,
  projectLooks,
} from "@instrument-org/workspace/client";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  ChangeCard,
  ChangeRow,
  OneChangeCard,
  SHOWN_ROWS,
  useChangeCardUndo,
} from "./change-card";
import {
  ProjectLineMark,
  ProjectMark,
  type ProjectMarkSpec,
} from "./window/project-mark";

/** A changes card's part, by where it is in its chat. */
export type ChangesCard = NonNullable<
  RPCInput["workspace"]["projects"]["undoChanges"]["card"]
>;

/**
 * What a turn's `instrument projects` commands changed or made, as a card
 * under the reply in the chats card's frame. One project heads the card;
 * several are under a heading drawn from the changes ("Changed the icons and
 * colors of 10 projects"), each with its mark as it is now and a line for
 * each kind of change: "Icon updated", "Renamed from", "Deleted", "New
 * project". Undo puts back whatever still stands as the turn left it,
 * deletes a project the turn made, and the card then shows every change
 * struck through.
 */
export function ProjectChangesCard({
  card,
  changes,
  undone: undoneBefore = false,
}: {
  /** Where the card is, for its Undo to mark it undone on every device. */
  card?: ChangesCard;
  changes: readonly ChangedProject[];
  /** Undone already, by this device or another. */
  undone?: boolean;
}) {
  const { data: projects = [] } = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const [expanded, setExpanded] = useState(false);
  const { undo, undone, undoing } = useChangeCardUndo({
    call: () =>
      rpcClient.workspace.projects.undoChanges.call({
        ...(card && { card }),
        changes: changes.map(({ fields, name, project }) => ({
          fields: [...fields],
          name,
          ...(project ? { project } : {}),
        })),
      }),
    said: {
      kept: "What you changed since was left as it is.",
      title: "Your projects are back the way they were",
    },
    undoneBefore,
  });

  const shown = expanded ? changes : changes.slice(0, SHOWN_ROWS);
  const cardUndo = {
    busy: undoing,
    onUndo: () => {
      void undo();
    },
  };
  const projectOf = (change: ChangedProject) =>
    projects.find((each) =>
      change.project
        ? each.id === change.project.id
        : each.name === change.name,
    );
  const [only] = changes;
  if (changes.length === 1 && only) {
    const { lines, look, ...face } = faceOf(only, projectOf(only), undone);
    return (
      <OneChangeCard
        {...face}
        icon={<ProjectMark className="size-5 rounded-md" project={look} />}
        // A change the app shows nowhere, such as what goes in the project,
        // has no line of its own.
        lines={
          lines.length > 0 ? lines : [{ key: "updated", words: "Updated" }]
        }
        slot="project-changes"
        undo={cardUndo}
        undone={undone}
      />
    );
  }

  return (
    <ChangeCard
      heading={projectChangesHeading(changes)}
      hidden={changes.length - shown.length}
      icon={CardsThreeIcon}
      onShowMore={() => {
        setExpanded(true);
      }}
      slot="project-changes"
      undo={cardUndo}
      undone={undone}
    >
      {shown.map((change) => {
        const { look, ...face } = faceOf(change, projectOf(change), undone);
        return (
          <ChangeRow
            {...face}
            key={change.name}
            lead={<ProjectLineMark project={look} />}
            struck={undone}
          />
        );
      })}
    </ChangeCard>
  );
}

/**
 * How the card shows one project the turn touched: its look and name, a line
 * for each change, and what a click on it opens. Undone, it is named and
 * marked as it is again, before the turn.
 */
function faceOf(
  change: ChangedProject,
  /** The project as the list has it now; absent for one gone. */
  project: (ProjectMarkSpec & { id: string; retired?: boolean }) | undefined,
  undone: boolean,
) {
  const { after: now, before } = projectLooks(change, { ...project });
  const look = undone ? before : now;
  return {
    lines: projectChangeLines(change).map((line) => ({
      key: line.kind,
      words:
        line.kind === "renamed"
          ? undone
            ? `Renamed to “${line.after}”`
            : `Renamed from “${line.before}”`
          : line.words,
    })),
    look,
    name: look.name ?? change.name,
    quiet: undone || project?.retired === true,
    ...(project &&
      !project.retired &&
      !undone && {
        onOpen: () => {
          openProjectDetails(project.id);
        },
      }),
  };
}
