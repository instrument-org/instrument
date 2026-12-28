import {
  type FileAbsence,
  fileAbsenceLabel,
} from "@/client/hooks/use-file-presence";
import { type NamedCloudService } from "@/shared/icloud-file";
import { CloudArrowDownIcon } from "@phosphor-icons/react/CloudArrowDown";
import { CloudSlashIcon } from "@phosphor-icons/react/CloudSlash";
import { type Icon } from "@phosphor-icons/react";

import { VersionTag } from "./version-tag";

/**
 * A picture or video card's file that isn't here to draw, in the card's
 * room: a dashed box with a glyph for why, and the file's name with what
 * the shared presence says of it (`fileAbsenceLabel`). A file on its way
 * from a cloud service wears a cloud; one that is gone, the card's own glyph.
 */
export function AbsentFileCard({
  absence,
  box,
  filename,
  label,
  missingGlyph: MissingGlyph,
  number,
  outer,
  percent,
  ref,
  service,
  slot,
}: {
  absence: FileAbsence;
  box: React.CSSProperties;
  filename: string;
  /** What is said of the file, where that is more than the presence knows. */
  label?: string;
  /** The card's glyph for a file that is gone. */
  missingGlyph: Icon;
  /** The version the card stands for, once its chat numbers the file's. */
  number?: number;
  outer: React.CSSProperties;
  /** How much of a downloading file is here, 0 to 100 (`fileAbsenceLabel`). */
  percent?: number;
  ref?: React.Ref<HTMLSpanElement>;
  /** The service the file is on its way from (`fileAbsenceLabel`). */
  service?: NamedCloudService;
  slot: "picture-card" | "video-card";
}) {
  let Glyph = CloudArrowDownIcon;
  if (absence === "missing") {
    Glyph = MissingGlyph;
  } else if (absence === "not-synced") {
    Glyph = CloudSlashIcon;
  }
  return (
    <span
      className="not-prose flex min-w-0 shrink-0 flex-col select-none"
      data-slot={slot}
      ref={ref}
      style={outer}
    >
      <span
        className="relative grid place-items-center rounded-xl border border-dashed border-border bg-muted/40"
        style={box}
      >
        <Glyph className="size-5.5 text-muted-foreground/60" />
        {number !== undefined && (
          <VersionTag className="absolute top-2.5 right-2.5" number={number} />
        )}
      </span>
      <span className="mt-1 flex h-6 min-w-0 items-center gap-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{filename}</span>
        <span className="shrink-0 whitespace-pre">
          · {label ?? fileAbsenceLabel(absence, service, percent)}
        </span>
      </span>
    </span>
  );
}
