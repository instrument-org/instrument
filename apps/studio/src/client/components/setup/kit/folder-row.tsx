import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { FolderTrail } from "@/client/components/folder-trail";
import { DestinationRow } from "@/client/components/instrument-folder";
import { type Destination } from "@/client/components/instrument-folder-steps";
import { Button } from "@/client/components/ui/button";
import { RadioGroupItem } from "@/client/components/ui/radio-group";
import { cn } from "@/client/lib/utils";
import { ShieldWarningIcon } from "@phosphor-icons/react/ShieldWarning";
import { type ReactNode } from "react";

import { SetupRowButton } from "./setup-row";

/**
 * Where the Instrument folder will be: "Location" over a card with the
 * folder as the move confirmation draws it (`DestinationRow`) and Change at
 * its end (`changeLabel`). Without a `path` yet the card keeps its place
 * with a blank line. A folder Instrument can't open is grayed out (`dim`).
 * A note about the folder (`FolderNote`) goes inside the card, under the
 * path.
 */
export function FolderLocation({
  changeLabel = "Change",
  children,
  destination,
  dim = false,
  line,
  onChange,
  path,
  withContents = true,
}: {
  changeLabel?: string;
  children?: ReactNode;
  destination?: Destination | undefined;
  dim?: boolean;
  /** A line under the path about where it is. */
  line?: ReactNode;
  onChange?: () => void;
  path?: string | undefined;
  /** Says what is in the folder under its path; off where a note says it. */
  withContents?: boolean;
}) {
  const change = onChange && (
    <Button className="px-3" onClick={onChange} variant="outline">
      {changeLabel}
    </Button>
  );
  return (
    <div className="flex w-140 max-w-full flex-col gap-1.5">
      <p className="pl-4 text-xs font-medium text-muted-foreground">Location</p>
      <div className="overflow-hidden rounded-2xl border bg-card">
        {path === undefined ? (
          <div className="flex items-center gap-3 px-4 py-3">
            <span aria-hidden className="flex flex-1 py-0.75">
              <span className="h-3.5 w-56 rounded-xs bg-muted" />
            </span>
            {change}
          </div>
        ) : (
          <DestinationRow
            appearance="setup"
            className="px-4"
            destination={destination}
            dim={dim}
            end={change}
            line={line}
            path={path}
            withContents={withContents}
          />
        )}
        {children}
      </div>
    </div>
  );
}

/**
 * The inset note under the folder's path: what Instrument found there or
 * what happened, and one thing to do about it.
 */
export function FolderNote({
  action,
  icon,
  line,
  title,
}: {
  action?: { label: string; onClick: () => void };
  icon?: ReactNode;
  line: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className="px-2 pb-2">
      <div className="flex items-center gap-4 rounded-2xl border border-black/5 bg-brown-100 px-4 py-3 dark:border-white/5 dark:bg-white/5">
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-brown-300 text-brown-700 [&_svg]:size-5",
            "dark:bg-white/10 dark:text-brown-300",
          )}
        >
          {icon === undefined ? <ShieldWarningIcon /> : icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-pretty text-foreground">
            {title}
          </p>
          <p className="text-xs/4.5 text-pretty text-gray-600 dark:text-muted-foreground">
            {line}
          </p>
        </div>
        {action && (
          <SetupRowButton onClick={action.onClick}>
            {action.label}
          </SetupRowButton>
        )}
      </div>
    </div>
  );
}

/**
 * One place the Instrument folder can go, inside a `RadioGroup`, drawn as
 * setup's model rows draw a choice: the radio, the place's icon in its well,
 * its name over a line saying what it gives, and the folder it makes there.
 * The whole row chooses it. An `off` place can't be chosen, its line says
 * why, and `end` is the way to turn it on.
 */
export function PlaceRow({
  end,
  icon,
  id,
  isOff = false,
  isSelected,
  line,
  path,
  title,
  value,
}: {
  end?: ReactNode;
  icon: ReactNode;
  /** Unique in the page, for the label to point at its radio. */
  id: string;
  isOff?: boolean;
  isSelected: boolean;
  line?: ReactNode;
  /** The folder it makes there; none for a place that is off. */
  path?: string | undefined;
  title: ReactNode;
  value: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-16 w-full items-center gap-3.5 rounded-xl px-4 py-3",
        isSelected ? "bg-setup-picked" : !isOff && "hover:bg-muted/60",
      )}
      htmlFor={id}
    >
      <RadioGroupItem
        className={cn(
          "size-5 border-gray-400 data-[state=checked]:border-brand-600 dark:data-[state=checked]:border-brand-400 data-[state=checked]:[&_svg]:fill-brand-600 dark:data-[state=checked]:[&_svg]:fill-brand-400",
          isOff && "opacity-60",
        )}
        disabled={isOff}
        id={id}
        value={value}
      />
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-foreground/5 text-foreground/70 [&_svg]:size-5",
          isOff && "opacity-60",
        )}
      >
        {icon}
      </span>
      <span
        className={cn("flex min-w-0 flex-1 flex-col", isOff && "opacity-60")}
      >
        <span className="text-sm font-medium text-foreground">{title}</span>
        {line && (
          <span className="text-xs text-pretty text-muted-foreground">
            {line}
          </span>
        )}
        {path !== undefined && (
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground/80">
            <FileSystemFolderGlyph className="h-3 w-auto shrink-0" />
            <FolderTrail
              className="min-w-0 text-xs"
              lastHasMenu={false}
              muteParents
              path={path}
            />
          </span>
        )}
      </span>
      {end}
    </label>
  );
}
