import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import {
  AppChipIcon,
  ChipBody,
  ChipButton,
  INLINE_CHIP_CLASS_NAME,
  ProjectChipIcon,
} from "@/client/components/inline-link";
import {
  type AccountFace,
  AccountIcon,
} from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  namesService,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import {
  ProjectMark,
  type ProjectMarkSpec,
} from "@/client/components/window/project-mark";
import {
  type AppMention as AppMentionRef,
  type ProjectMention as ProjectMentionRef,
} from "@/client/lib/app-mention";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { cn } from "@/client/lib/utils";
import { type ReactNode } from "react";

/** What a menu needs of an app to offer it and draw its row. */
export interface ComposerApp extends AppMentionRef {
  /** The account's mark, where the app's icon wears one. */
  face?: AccountFace | undefined;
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
 * One that names an account goes by what the account is called at the moment.
 * A press opens the app's page.
 */
export function AppMention({ app }: { app: AppMentionRef }) {
  const known = useAppsBySlug().get(app.slug);
  return (
    <ScreenChip href={`/apps/${app.slug}`}>
      <ChipBody icon={<AppChipIcon label={app.name} slug={app.slug} />}>
        {known === undefined
          ? app.name
          : namesService(app.name, app.slug, known)
            ? known.name
            : (known.title ?? known.name)}
      </ChipBody>
    </ScreenChip>
  );
}

/**
 * A chip in the composer's words that opens a screen of the window's, by the
 * gestures the transcript's chips answer; inert where nothing can be opened.
 */
function ScreenChip({ children, href }: { children: ReactNode; href: string }) {
  const gestures = useOpenGestures({ href, kind: "screen" });
  const open = gestures.destinations.find((entry) => entry.id === "open");
  if (!open) {
    return (
      <span className={cn(INLINE_CHIP_CLASS_NAME, "hover:bg-muted/50")}>
        {children}
      </span>
    );
  }
  return (
    <ChipButton
      onActivate={gestures.opening(open.run).onClick}
      onAuxClick={gestures.onAuxClick}
      onContextMenu={gestures.onContextMenu}
      // The composer's own controls stay the tab order.
      tabIndex={-1}
    >
      {children}
    </ChipButton>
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
      <AccountIcon face={app.face}>
        <AppIcon
          className="size-4! rounded-[3px]"
          name={app.name}
          icon={app.icon}
          site={app.site}
          size="sm"
        />
      </AccountIcon>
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
 * to a project, so what was written and what was sent read as one thing. A
 * press opens the project's page.
 */
export function ProjectMention({ project }: { project: ProjectMentionRef }) {
  return (
    <ScreenChip href={`/projects/${project.id}`}>
      <ChipBody icon={<ProjectChipIcon id={project.id} />}>
        {project.name}
      </ChipBody>
    </ScreenChip>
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
