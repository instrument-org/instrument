import { ScreenLink } from "@/client/components/skill-link";
import { memoryHref, skillHref } from "@/client/components/window/tab-location";
import { SKILL_LIST_STALE_TIME_MS } from "@/client/lib/skill-query";
import { rpcClient } from "@/client/rpc/client";
import {
  type SessionMessageDataPart,
  setupChangesHeading,
  setupChangeWord,
} from "@instrument-org/workspace/client";
import { skillMentionLabel } from "@instrument-org/shared/skill-mention";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { FingerprintIcon } from "@phosphor-icons/react/Fingerprint";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  ChangeCard,
  ChangeRow,
  SHOWN_ROWS,
  useChangeCardUndo,
} from "./change-card";
import { type ChangesCard } from "./project-changes-card";
import { TextEdits } from "./text-edits";

type SetupChange =
  SessionMessageDataPart.SetupChangesDataPart["changes"][number];

const NAME_LINK_CLASS_NAME = "block max-w-full truncate hover:underline";

/** The rows a card shows now, and the Show more that opens the rest. */
function useShown<T>(rows: readonly T[]) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, SHOWN_ROWS);
  return {
    hidden: rows.length - shown.length,
    onShowMore: () => {
      setExpanded(true);
    },
    shown,
  };
}

/** A memory's name as words: `quote-annual-prices` is "Quote annual prices". */
function memoryTitle(name: string): string {
  const words = name.replaceAll("-", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A memory's first line in quotes, which is the fact when the rest is detail. */
function quoted(text: string): string {
  return `“${text.split("\n")[0]?.trim() ?? ""}”`;
}

/**
 * What a turn saved, changed and forgot in the person's memory, a row per
 * memory with what it now says. Undo forgets what the turn saved and puts
 * back what it changed or forgot, where the memory still says what the turn
 * left; a memory written by hand, with no text recorded, is listed but not
 * taken back.
 */
export function MemoryChangesCard({
  card,
  changes,
  undone: undoneBefore = false,
}: {
  card?: ChangesCard;
  changes: readonly SetupChange[];
  undone?: boolean;
}) {
  const recorded = changes.flatMap((change) =>
    change.memory ? [{ memory: change.memory, name: change.name }] : [],
  );
  const { undo, undone, undoing } = useChangeCardUndo({
    call: () =>
      rpcClient.workspace.memory.undoChanges.call({
        ...(card && { card }),
        changes: recorded,
      }),
    said: {
      kept: "Memories you changed later weren’t affected.",
      title: "Memory changes undone",
    },
    undoneBefore,
  });
  const { hidden, onShowMore, shown } = useShown(changes);
  return (
    <ChangeCard
      heading={setupChangesHeading("memory", changes)}
      hidden={hidden}
      icon={FingerprintIcon}
      onShowMore={onShowMore}
      slot="memory-changes"
      {...(recorded.length > 0 && {
        undo: {
          busy: undoing,
          onUndo: () => {
            void undo();
          },
        },
      })}
      undone={undone}
    >
      {shown.map((change) => {
        const word = setupChangeWord("memory", change.change);
        const gone = change.change === "removed";
        // What it says now, or what it said when the line says it is gone.
        const text = gone ? change.memory?.before : change.memory?.after;
        const title = memoryTitle(change.name);
        return (
          <ChangeRow
            key={change.name}
            lines={[
              {
                key: "said",
                words: text ? `${word}: ${quoted(text)}` : word,
              },
            ]}
            name={
              gone || undone ? (
                title
              ) : (
                <ScreenLink
                  className={NAME_LINK_CLASS_NAME}
                  href={memoryHref(change.name)}
                >
                  {title}
                </ScreenLink>
              )
            }
            quiet={gone || undone}
            struck={gone || undone}
          />
        );
      })}
    </ChangeCard>
  );
}

/**
 * The skills a turn created, changed or removed, a row per skill by the
 * name the person types it by, with what a new one is for and what changed in
 * what another says. There is no Undo: a skill can be several
 * long files, and taking back part of one would break it.
 */
export function SkillChangesCard({
  changes,
}: {
  changes: readonly SetupChange[];
}) {
  // Shares the cache the composer's slash menu fills, so finding a skill is
  // a lookup rather than another walk of every skill source.
  const { data: skills = [] } = useQuery(
    rpcClient.workspace.skill.list.queryOptions({
      staleTime: SKILL_LIST_STALE_TIME_MS,
    }),
  );
  const { hidden, onShowMore, shown } = useShown(changes);
  return (
    <ChangeCard
      heading={setupChangesHeading("skill", changes)}
      hidden={hidden}
      icon={CubeIcon}
      onShowMore={onShowMore}
      slot="skill-changes"
    >
      {shown.map((change) => {
        // The names are folders in the workspace's skills, which `editable` marks.
        const skill = skills.find(
          (each) => each.editable && each.name === change.name,
        );
        // A skill that opted out of being invoked by hand goes by its bare
        // name, since the slash form would say it can be.
        const label =
          skill?.userInvocable === false
            ? change.name
            : skillMentionLabel(change.name);
        const gone = change.change === "removed";
        return (
          <ChangeRow
            key={change.name}
            lines={skillLines(change)}
            name={
              skill && !gone ? (
                <ScreenLink
                  className={NAME_LINK_CLASS_NAME}
                  href={skillHref(skill.id)}
                >
                  {label}
                </ScreenLink>
              ) : (
                label
              )
            }
            quiet={gone}
          >
            {change.skill?.edits && change.skill.edits.length > 0 && (
              <TextEdits
                edits={change.skill.edits}
                more={change.skill.moreEdits}
              />
            )}
          </ChangeRow>
        );
      })}
    </ChangeCard>
  );
}

/** The line under a skill's name; none where the edits under it say it. */
function skillLines({ change, skill }: SetupChange) {
  const word = setupChangeWord("skill", change);
  if (skill?.description) {
    return [
      { key: "for", words: `${word}: ${skill.description}`, wraps: true },
    ];
  }
  if (skill?.edits) {
    return skill.edits.length > 0
      ? []
      : [{ key: "files", words: "Updated its other files" }];
  }
  return [{ key: "done", words: word }];
}
