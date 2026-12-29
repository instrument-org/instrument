import { FoldedNameTooltip } from "../folded-name-tooltip";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { cn } from "@/client/lib/utils";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { XIcon } from "@phosphor-icons/react/X";
import { useState } from "react";

import { type Project } from "./chats";
import { projectColor } from "./project-colors";
import { ProjectMark } from "./project-mark";
import { projectTint } from "./project-tint";

/**
 * The Project button beside a new chat's plus: a list of the workspace's
 * projects to type into, Return taking the first match, and a new one at its
 * foot, named for what was typed. Once one is picked
 * the button wears that project's mark, name and tint, with an × that takes
 * it off. In a narrow composer it is the mark alone, its name in the label.
 */
export function NewChatProjectButton({
  isOpen,
  onNew,
  onOpenChange,
  onPick,
  onReturnFocus,
  picked,
  projects,
}: {
  /** Whether its list is open, which `/project` in the box opens too. */
  isOpen: boolean;
  /** Makes a project for the new chat, named for what was typed when anything was. */
  onNew: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  /** Files the new chat under a project, or under none. */
  onPick: (project: Project | undefined) => void;
  /** Puts the caret back in the prompt once the list has done its job. */
  onReturnFocus: () => void;
  picked: Project | undefined;
  projects: Project[];
}) {
  const [find, setFind] = useState("");
  const name = find.trim();
  const chose = (project: Project | undefined) => {
    onOpenChange(false);
    setFind("");
    onPick(project);
    onReturnFocus();
  };
  return (
    <span
      className={cn(
        "flex h-7 shrink-0 items-center rounded-full text-xs",
        picked
          ? "bg-(--project-tint-surface) font-medium text-(--project-tint-ink) project-tint"
          : "text-muted-foreground ring-1 ring-foreground/10",
      )}
      data-slot="new-chat-project"
      style={picked ? projectTint(projectColor(picked)) : undefined}
    >
      <Popover
        onOpenChange={(next) => {
          onOpenChange(next);
          setFind("");
        }}
        open={isOpen}
      >
        <FoldedNameTooltip
          name={picked ? picked.name : "Project"}
          trigger={(chip) => <PopoverTrigger asChild>{chip}</PopoverTrigger>}
        >
          <button
            aria-label={picked ? `Project: ${picked.name}` : "Project"}
            className={cn(
              "flex h-full items-center gap-1.5 rounded-full pl-1.75",
              picked ? "pr-1" : "pr-1.75 hover:text-foreground",
            )}
            type="button"
          >
            {picked ? (
              <ProjectMark plain project={picked} />
            ) : (
              <CardsThreeIcon className="size-3.5 shrink-0" />
            )}
            <span
              className={cn("flex items-center gap-1.5", !picked && "pr-0.75")}
              data-fold="project"
            >
              <span className="max-w-36 truncate">
                {picked ? picked.name : "Project"}
              </span>
              {!picked && <CaretDownIcon className="size-2.5 shrink-0" />}
            </span>
          </button>
        </FoldedNameTooltip>
        <PopoverContent
          align="start"
          className="flex w-64 flex-col rounded-[20px] p-0"
          // The caret goes back to the prompt, which `chose` does for a pick
          // and Escape leaves to this.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onReturnFocus();
          }}
          side="bottom"
        >
          <Command label="Projects">
            <div className="shrink-0 border-b p-1">
              <CommandInput
                autoFocus
                className="h-8 py-0"
                containerClassName="h-8 px-2.5"
                onValueChange={setFind}
                placeholder="Find or make a project"
                value={find}
              />
            </div>
            <CommandList className="p-1">
              {projects.map((project) => (
                <CommandItem
                  className="rounded-2xl"
                  key={project.id}
                  onSelect={() => {
                    chose(project);
                  }}
                  value={project.name}
                >
                  <ProjectMark project={project} />
                  <span className="min-w-0 flex-1 truncate">
                    {project.name}
                  </span>
                  {picked?.id === project.id && (
                    <CheckIcon className="size-4" />
                  )}
                </CommandItem>
              ))}
              <div className="[[data-slot=command-item]~&]:-mx-1 [[data-slot=command-item]~&]:mt-1 [[data-slot=command-item]~&]:border-t [[data-slot=command-item]~&]:px-1 [[data-slot=command-item]~&]:pt-1">
                <CommandItem
                  className="rounded-2xl"
                  onSelect={() => {
                    onOpenChange(false);
                    setFind("");
                    onNew(name);
                  }}
                  // With the typed words in it, so they never filter it out.
                  value={`New Project ${name}`}
                >
                  <PlusIcon className="size-4" />
                  <span className="min-w-0 truncate">
                    {name ? `New Project “${name}”…` : "New Project…"}
                  </span>
                </CommandItem>
              </div>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {picked && (
        <button
          aria-label={`Take out of ${picked.name}`}
          className="mr-1 grid size-5 shrink-0 place-items-center rounded-full hover:bg-(--project-tint-edge)"
          onClick={() => {
            chose(undefined);
          }}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}
