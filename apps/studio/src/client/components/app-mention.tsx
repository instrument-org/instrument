import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import {
  AppChipIcon,
  ChipBody,
  INLINE_CHIP_CLASS_NAME,
  ProjectChipIcon,
} from "@/client/components/inline-link";
import { AppIcon } from "@/client/components/window/app-icon";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import {
  ProjectMark,
  type ProjectMarkSpec,
} from "@/client/components/window/project-mark";
import {
  type AppMention as AppMentionRef,
  type ProjectMention as ProjectMentionRef,
} from "@/client/lib/app-mention";
import { cn } from "@/client/lib/utils";
import { createContext, type ReactNode, useContext } from "react";

/**
 * Draws an app's chip in the composer in place of the plain one, where the
 * host has its own for that app; undefined leaves the plain chip.
 */
export const AppChipContext = createContext<
  ((app: AppMentionRef) => ReactNode) | null
>(null);

/** What a menu needs of an app to offer it and draw its row. */
export interface ComposerApp extends AppMentionRef {
  /** The installed app's own icon, for a local server that drives one. */
  icon?: string | undefined;
  /** The service's origin, for its icon. */
  site?: string | undefined;
}

/**
 * An app named in the composer: the same chip the transcript draws for a link
 * into the app, so what was written and what was sent read as one thing. The
 * icon and name come from the same lookup the transcript's chip uses, the
 * apps the workspace has and the directory's catalog, so an app named before
 * it is connected (a directory card's Connect) has its face in the draft too.
 * A slug neither knows wears the generic mark and the name the token carries.
 * A host with its own chip for the app (`AppChipContext`) draws that instead.
 */
export function AppMention({ app }: { app: AppMentionRef }) {
  const known = useAppsBySlug().get(app.slug);
  const own = useContext(AppChipContext)?.(app);
  if (own !== undefined) {
    return own;
  }
  return (
    <span
      className={cn(INLINE_CHIP_CLASS_NAME, "hover:bg-muted/50")}
      data-app={app.slug}
    >
      <ChipBody icon={<AppChipIcon slug={app.slug} />}>
        {known?.name ?? app.name}
      </ChipBody>
    </span>
  );
}

/** An app as the @ menu lays it out: its icon and its name with the matched run marked. */
export function AppMenuRow({
  app,
  ranges,
}: {
  app: ComposerApp;
  ranges: null | number[];
}) {
  return (
    <>
      <AppIcon
        className="size-4! rounded-[3px]"
        name={app.name}
        icon={app.icon}
        site={app.site}
        size="sm"
      />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        <FuzzyHighlight ranges={ranges} text={app.name} />
      </span>
    </>
  );
}

/** What a menu needs of a project to offer it and draw its row. */
export interface ComposerProject extends ProjectMarkSpec {
  id: string;
  name: string;
}

/**
 * A project named in the composer: the chip the transcript draws for a link
 * to a project, so what was written and what was sent read as one thing.
 */
export function ProjectMention({ project }: { project: ProjectMentionRef }) {
  return (
    <span
      className={cn(INLINE_CHIP_CLASS_NAME, "hover:bg-muted/50")}
      data-project={project.id}
    >
      <ChipBody icon={<ProjectChipIcon id={project.id} />}>
        {project.name}
      </ChipBody>
    </span>
  );
}

/** A project as the @ menu lays it out: its mark and its name with the matched run marked. */
export function ProjectMenuRow({
  project,
  ranges,
}: {
  project: ComposerProject;
  ranges: null | number[];
}) {
  return (
    <>
      <ProjectMark project={project} />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        <FuzzyHighlight ranges={ranges} text={project.name} />
      </span>
    </>
  );
}
