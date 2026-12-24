import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { useEditWorkspaceInstructions } from "@/client/hooks/use-edit-workspace-instructions";
import { rpcClient } from "@/client/rpc/client";
import {
  type SessionMessageDataPart,
  setupChangeSentence,
} from "@instrument-org/workspace/client";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { FileTextIcon } from "@phosphor-icons/react/FileText";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";

import { ChatLine } from "./chat-line";
import { type ChangesCard, ProjectChangesCard } from "./project-changes-card";
import { MemoryChangesCard, SkillChangesCard } from "./setup-change-cards";
import { ProjectPill } from "./window/chat-row";

type SetupChange =
  SessionMessageDataPart.SetupChangesDataPart["changes"][number];

/**
 * What a turn did to the person's projects, memories and skills: a card
 * for each kind, in that order, each with Undo where its changes can be
 * taken back. An app gets no card: the sign-in card and the reply already
 * say what happened to it. Only the turn's own writes are here, so each row is
 * something this chat did. A project whose file was only written to, with
 * nothing recorded of what changed, keeps a line of its own above them, and
 * so do the instructions every chat follows.
 */
export function SetupChangesNote({
  card,
  changes,
  memoryUndone = false,
  undone = false,
}: {
  /** Where the card is, for its Undo to mark it undone. */
  card?: ChangesCard;
  changes: SetupChange[];
  /** The memories card undone already, by this device or another. */
  memoryUndone?: boolean;
  /** The projects card undone already, by this device or another. */
  undone?: boolean;
}) {
  const onProjectCard = (change: SetupChange) =>
    change.kind === "project" &&
    (change.fields !== undefined ||
      (change.change === "added" && change.project !== undefined));
  const projects = changes.filter(onProjectCard).map((change) => ({
    fields: change.fields ?? [],
    name: change.name,
    ...(change.project ? { project: change.project } : {}),
  }));
  const lines = changes.filter(
    (change) =>
      change.kind === "instructions" ||
      (change.kind === "project" && !onProjectCard(change)),
  );
  const of = (kind: SetupChange["kind"]) =>
    changes.filter((change) => change.kind === kind);
  const memories = of("memory");
  const skills = of("skill");
  const hasCards =
    projects.length > 0 || memories.length > 0 || skills.length > 0;
  // An app's change alone leaves the row empty, which takes no room.
  if (lines.length === 0 && !hasCards) {
    return null;
  }
  return (
    <div className="flex flex-col gap-4.5">
      {lines.length > 0 && (
        <div>
          {lines.map((change) =>
            change.kind === "instructions" ? (
              <ChatLine icon={<FileTextIcon />} key="instructions">
                <WorkspaceInstructionsSentence change={change} />
              </ChatLine>
            ) : (
              <ChatLine
                icon={<CardsThreeIcon />}
                key={`project:${change.name}`}
              >
                <ProjectSentence change={change} />
              </ChatLine>
            ),
          )}
        </div>
      )}
      {hasCards && (
        <div className="flex flex-col gap-2">
          {projects.length > 0 && (
            <ProjectChangesCard
              changes={projects}
              {...(card && { card })}
              undone={undone}
            />
          )}
          {memories.length > 0 && (
            <MemoryChangesCard
              changes={memories}
              {...(card && { card })}
              undone={memoryUndone}
            />
          )}
          {skills.length > 0 && <SkillChangesCard changes={skills} />}
        </div>
      )}
    </div>
  );
}

/**
 * The line `setupChangeSentence` words, with the item's name drawn by
 * `link` while the item is still there.
 */
function Sentence({
  change,
  label,
  link,
}: {
  change: SetupChange;
  label?: string;
  link?: (label: ReactNode) => ReactNode;
}) {
  const sentence = setupChangeSentence(change, label ? { label } : {});
  return (
    <>
      {sentence.before}
      {link && change.change !== "removed"
        ? link(sentence.label)
        : sentence.label}
      {sentence.after}
    </>
  );
}

function WorkspaceInstructionsSentence({ change }: { change: SetupChange }) {
  const editInstructions = useEditWorkspaceInstructions();
  return (
    <Sentence
      change={change}
      {...(editInstructions && {
        link: (label: ReactNode) => (
          <button
            className="underline-offset-2 hover:underline"
            onClick={() => {
              void editInstructions();
            }}
            type="button"
          >
            {label}
          </button>
        ),
      })}
    />
  );
}

function ProjectSentence({ change }: { change: SetupChange }) {
  const { data: projects = [] } = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  // The line names the project's folder, which is its name.
  const project = projects.find(
    (each) => each.name === change.name && !each.retired,
  );
  return (
    <Sentence
      change={change}
      {...(project && {
        link: () => (
          <button
            className="inline-flex align-middle"
            onClick={() => {
              openProjectDetails(project.id);
            }}
            type="button"
          >
            <ProjectPill project={project} />
          </button>
        ),
      })}
    />
  );
}
