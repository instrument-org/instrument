import { projectColor } from "@/client/components/window/project-colors";
import { projectIcon } from "@/client/components/window/project-icons";
import { projectTint } from "@/client/components/window/project-tint";
import { cn, isMacOS } from "@/client/lib/utils";
import { type ReactNode } from "react";

/** What a project is marked with, whatever the user has and has not chosen. */
export interface ProjectMarkSpec {
  color?: string;
  emoji?: string;
  /** A Phosphor icon's name, drawn in the project's ink; a name outside this build's set is passed over. */
  icon?: string;
  name?: string;
}

/**
 * The mark that stands for a project wherever one is named: its icon or its
 * emoji on a tile of its color, never a word. Sized for where it sits, from a
 * row's header line up to the dialog that chooses it. `plain` leaves the tile
 * out, for a mark set on a surface of its own.
 */
export function ProjectMark({
  className,
  plain = false,
  size = "md",
  project,
}: {
  className?: string;
  plain?: boolean;
  size?: "lg" | "md" | "sm";
  project: ProjectMarkSpec;
}) {
  const box =
    size === "lg"
      ? "size-11 rounded-xl text-[22px]"
      : size === "sm"
        ? "size-3.5 rounded-sm text-[9px]"
        : "size-4 rounded text-[10px]";
  return (
    <span
      aria-hidden
      className={cn(
        // Layout containment keeps the letter's baseline inside: set in a
        // line, as a chip's icon is, the tile sits on its bottom edge as an
        // icon does, wherever its letter or emoji sits.
        "inline-grid shrink-0 place-items-center leading-none [contain:layout] project-tint select-none",
        box,
        className,
      )}
      style={{
        // A tint rather than a fill: the emoji has to stay legible on it, and a
        // row of solid squares would read as a toolbar.
        ...(plain
          ? {}
          : { background: "var(--project-tint-surface, var(--card))" }),
        ...projectTint(projectColor(project)),
      }}
    >
      <ProjectFace plain={plain} project={project} />
    </span>
  );
}

/** How far a corner badge reaches past the mark's right and bottom edges, in px. */
const BADGE_PAST = 4;
/** A corner badge's side, in px. */
const BADGE_SIZE = 10;
/** The gap cut around a corner badge, so it reads on any row color. */
const BADGE_GAP = 1.5;
/** How far the mark's own corner marks may reach past it unclipped, in px. */
const BADGE_ROOM = 4;

/**
 * A row's mark wearing a project's mark as a small badge over its lower
 * right corner, for a chat filed under a project its place in the sidebar
 * does not show. The badge cuts its outline out of the mark rather than
 * painting a ring in the row's color, so it sits right on a row at rest,
 * under the pointer or up.
 */
export function ProjectBadge({
  children,
  project,
}: {
  children: ReactNode;
  project: ProjectMarkSpec;
}) {
  const cut = `${BADGE_SIZE - BADGE_PAST + BADGE_GAP}px`;
  return (
    <span className="relative flex shrink-0">
      {/* A mask hides whatever lies outside its element's box, so the box
          reaches BADGE_ROOM past the mark on every side, padded out and
          pulled back in by the same margin, to keep a dot on the mark's
          corner (`ChatMarkDot`) whole. */}
      <span
        className="flex"
        style={{
          margin: -BADGE_ROOM,
          maskComposite: "exclude",
          maskImage: "linear-gradient(#000 0 0), linear-gradient(#000 0 0)",
          maskPosition: `0 0, right ${BADGE_ROOM}px bottom ${BADGE_ROOM}px`,
          padding: BADGE_ROOM,
          maskRepeat: "no-repeat",
          maskSize: `100% 100%, ${cut} ${cut}`,
        }}
      >
        {children}
      </span>
      <ProjectMark
        className="absolute -right-1 -bottom-1 size-2.5 rounded-[2px] text-[6px]"
        project={project}
        size="sm"
      />
    </span>
  );
}

/**
 * What stands for a project on its tile: its icon or its emoji if it has one,
 * and otherwise the first letter of its name, so a project whose mark the user
 * never chose still has to be told apart from its neighbors at a glance.
 */
function ProjectFace({
  plain,
  project,
}: {
  plain: boolean;
  project: ProjectMarkSpec;
}) {
  // The tint's ink rather than the color itself: a pale pick's own hex
  // would vanish on its own tile.
  const ink = { color: "var(--project-tint-ink, currentColor)" };
  const icon = projectIcon(project.icon);
  if (icon) {
    // A share of the box rather than of the type, so the glyph sits in the
    // tile with a margin, and fills the box where there is no tile. A `size-`
    // class rather than the `size` prop, since a menu item sizes every svg in
    // it that has no `size-` class of its own.
    return (
      <icon.Icon
        className={plain ? "size-full" : "size-[62%]"}
        style={ink}
        weight="fill"
      />
    );
  }
  if (project.emoji) {
    // Apple Color Emoji under Inter's line box draws half a pixel high at
    // every tile size (2pt above, 3pt below on a 16pt tile), so a tile
    // nudges it down to even the gaps. At 2x that half pixel is the one
    // device pixel there is to move, and a plain mark's emoji, the larger
    // one beside a sidebar project's name, reads low moved to the exact
    // middle, so it is left as it draws. Other systems' emoji fonts sit
    // differently and are left as they draw too.
    return (
      <span className={isMacOS() && !plain ? "translate-y-[0.5px]" : undefined}>
        {project.emoji}
      </span>
    );
  }
  // By grapheme, so a name that starts with an emoji or an accented letter
  // gives one character rather than half of one.
  const [first] = new Intl.Segmenter().segment(project.name ?? "?");
  // Trimmed to the capital's own height, so the tile centers the letter
  // rather than the line box around it, whose ascender and leading sit it
  // high or low by up to half a pixel depending on the size and the line
  // height it inherits.
  return (
    <span
      className="font-semibold uppercase [text-box:trim-both_cap_alphabetic]"
      style={ink}
    >
      {first?.segment ?? "?"}
    </span>
  );
}
