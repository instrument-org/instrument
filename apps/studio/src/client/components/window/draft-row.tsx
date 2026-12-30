import { type Draft } from "@/shared/drafts";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { CircleDashedIcon } from "@phosphor-icons/react/CircleDashed";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { fileHref, folderHref } from "@/shared/computer-href";
import { unique } from "radashi";
import { type ReactNode } from "react";

import { UNSENT_ASK_WORDS, useIsUnsentAsk } from "../unsent-ask-note";
import { useAppsBySlug } from "./apps-by-slug";

import { ProjectWords } from "./chat-row";
import { activityLabel, draftName, type Project } from "./chats";
import { FadeTitle } from "./fade-title";
import { screenIdentity } from "./screen-presentation";
import { RowActionBar } from "./row-action-bar";
import { type RowAction, rowClassName } from "./row-shell";

/**
 * One draft in the Drafts place, laid out the way a chat's row is so the
 * list reads the same whichever it holds: a dashed circle in the gutter
 * where a chat wears its state, the project it will be filed under as a pill,
 * its name (`draftName`) as the title, "Draft" in muted where a chat's
 * latest line goes with the marks of what it holds beside it, and when it
 * was last touched at the far right. A plain
 * click, or Enter, opens the draft to go on writing; deleting it is the one
 * action at the row's edge and on its menu, and takes no confirming, since
 * the caller says what was deleted and offers it back.
 */
export function DraftRow({
  draft,
  now,
  onDelete,
  onOpen,
  projects,
}: {
  draft: Draft;
  /** The moment the time at the row's end is read against. */
  now: Date;
  onDelete: () => void;
  onOpen: () => void;
  projects: Project[];
}) {
  const project = projects.find((entry) => entry.id === draft.projectId);
  const actions: RowAction[] = [
    {
      icon: <TrashIcon className="size-3.5" />,
      id: "delete",
      label: "Delete Draft",
      run: onDelete,
    },
  ];
  const pill = project && <ProjectWords foldsToMark project={project} />;
  const title = (
    <FadeTitle className="min-w-0 flex-1 text-[13px] text-foreground/90">
      {draftName(draft) ?? "New chat"}
    </FadeTitle>
  );
  const isUnsentAsk = useIsUnsentAsk(draft.id);
  const standing = (
    <FadeTitle className="min-w-0 text-[12px] leading-5 text-muted-foreground">
      {isUnsentAsk ? UNSENT_ASK_WORDS : "Draft"}
    </FadeTitle>
  );
  const time = (
    <span className="shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
      {activityLabel(new Date(draft.updatedAt), now)}
    </span>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={rowClassName(false)}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target === event.currentTarget) {
              onOpen();
            }
          }}
          role="button"
          tabIndex={0}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <span aria-label="Draft" className="flex text-muted-foreground">
              <CircleDashedIcon className="size-3.5" />
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex h-5 items-center gap-1.5">
              {pill}
              {title}
              <RowActionBar actions={actions} resting={time} />
            </p>
            <p className="mt-0.5 flex items-center gap-2">
              {standing}
              <DraftMarks draft={draft} />
            </p>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={onOpen}>Open</ContextMenuItem>
        <ContextMenuSeparator />
        {actions.map((action) => (
          <ContextMenuItem
            key={action.id}
            onSelect={action.run}
            variant="destructive"
          >
            {action.icon}
            {action.label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** How many marks a draft's row shows of what it holds before a count of the rest. */
const ROW_MARKS = 5;

/**
 * The marks of what a draft holds: what its composer was given, by path, as
 * a folder or a file's type. A draft has no tabs of its own, and one a tab
 * is writing is not listed (`AppWindow`'s Drafts).
 */
function DraftMarks({ draft }: { draft: Draft }) {
  const appsBySlug = useAppsBySlug();
  const marks: { icon: ReactNode; key: string }[] = [
    ...(draft.context ?? []).flatMap((item) =>
      item.kind === "file" || item.kind === "folder" ? [item] : [],
    ),
    ...(draft.attached ?? []),
  ].map((item) => ({
    icon: screenIdentity(
      item.kind === "folder" ? folderHref(item.path) : fileHref(item.path),
      { appsBySlug },
    ).icon,
    key: item.path,
  }));
  const shown = unique(marks, (mark) => mark.key);
  if (shown.length === 0) {
    return null;
  }
  return (
    <span className="flex min-w-0 items-center gap-1 text-muted-foreground [&_img]:size-3.5 [&_img]:rounded-xs [&_svg]:size-3.5">
      {shown.slice(0, ROW_MARKS).map((mark) => (
        <span
          className="grid size-4 shrink-0 place-items-center"
          key={mark.key}
        >
          {mark.icon}
        </span>
      ))}
      {shown.length > ROW_MARKS && (
        <span className="text-[10px] font-medium">
          +{shown.length - ROW_MARKS}
        </span>
      )}
    </span>
  );
}
