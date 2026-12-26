import { CountedMark } from "@/client/components/counted-mark";
import { openSettings } from "@/client/atoms/settings-modal";
import { useSiteIcons } from "@/client/lib/same-icon-sites";
import { getToolStreamingLabel, TOOL_ICONS } from "@/client/lib/tool-display";
import { cn } from "@/client/lib/utils";
import {
  activityLine,
  type ActivityRow,
  type ChatId,
  countsLine,
  foldedActivityLines,
  imageModelName,
  type SessionMessagePart,
  stepLine,
  SUMMARIZING_LINE,
  thoughtText,
  type ToolName,
  type Turn,
  type TurnStep,
  splitWay,
} from "@instrument-org/workspace/client";
import { shownName, OUR_MODELS } from "@instrument-org/shared";
import { BrainIcon } from "@phosphor-icons/react/Brain";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { use, useState, type ReactNode } from "react";

import { ArrivingWords } from "../arriving-words";
import { ChatLineIcon } from "../chat-line";
import { WorkingMark } from "../icons/working-mark";
import { StepSentence } from "../message-part/step-sentence";
import { ToolCallBody } from "../message-part/tool-call";
import { makerOfModel } from "@/shared/activity-timeline";
import { Favicon } from "../favicon";
import { ModelMakerIcon } from "../model-maker-icon";
import { FileTypeIcon, resolveFileTypeIcon } from "../extend/file-system-icons";
import { useMaterialFileIconSprite } from "../extend/material-file-icons";
import { AppChipIcon } from "../inline-link";
import { AccountIcon } from "../window/account-mark";
import { AppIcon } from "../window/app-icon";
import { isSiteOf, useAppsBySlug } from "../window/apps-by-slug";
import { SessionMarkdown } from "../session-markdown";
import { ShimmerSweep } from "../shimmer-sweep";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { WarningMark } from "../warning-mark";
import { useReleaseAutoScroll } from "../transcript-scroll-context";
import { FOLD_TRANSITION } from "./card-motion";
import { useKeptOpen } from "./kept-open";
import { openedGapBetween, type RowEdges, type RowKind } from "./row-gaps";
import { MARKS_SHOWN, placeMarks } from "./place-marks";
import { RollingText } from "./rolling-text";
import { useStepPart } from "./transcript-data";
import { TranscriptActionsContext } from "./transcript-actions";
import { formatElapsed } from "@/client/lib/format-time";

import { useTicking } from "./time";

/**
 * A thought's words, set back from the work around them, with the space a
 * section label takes pulled in and lines set closer: a written answer's
 * rhythm is too loose here.
 */
export const THOUGHT_PROSE =
  "leading-5 opacity-50 prose-headings:mb-0! [&_:is(h1,h2,h3,h4,h5,h6)+p]:mt-1! [&>p.markdown-section-label]:mt-4! [&>p.markdown-section-label]:mb-0! [&>p.markdown-section-label+p]:mt-1!";

/**
 * One line: a mark at the left, words, the places it touched, and how long.
 * With no mark at all its words start where the mark would. Under the pointer
 * a line that opens lifts, past its own edges so nothing in it moves.
 */
export function RowLine({
  children,
  gap,
  isJump = false,
  isLive = false,
  isOpen,
  label,
  mark,
  onClick,
  places,
  right,
  rollKey,
  rowId,
  sweepsIn = false,
}: {
  children?: ReactNode;
  /** The space over it, in a list of lines and words. */
  gap?: number;
  /** Pressing it goes elsewhere in the transcript, rather than opening it. */
  isJump?: boolean;
  isLive?: boolean;
  isOpen?: boolean;
  label: string;
  mark?: ReactNode;
  onClick?: () => void;
  places?: ReactNode;
  right?: ReactNode;
  /** Rolls the label when this changes; without one the label just changes. */
  rollKey?: string;
  /** Names the row for the transcript debug page. */
  rowId?: string;
  /**
   * Sweeps a new label in left to right, as a chat's title arrives, for a
   * line that changes once its work is done: a roll reads as work going on.
   */
  sweepsIn?: boolean;
}) {
  const [shownLabel, setShownLabel] = useState(label);
  const [isSweeping, setIsSweeping] = useState(false);
  if (label !== shownLabel) {
    setShownLabel(label);
    setIsSweeping(sweepsIn);
  }
  const words = (
    <span
      className={cn(
        "block min-w-0 truncate",
        isLive
          ? "brand-shiny-text font-medium"
          : "text-muted-foreground group-hover/row:text-foreground",
        isSweeping && "title-arrival",
      )}
      // A label that changes again mid-sweep starts its own sweep.
      key={isSweeping ? label : undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) {
          setIsSweeping(false);
        }
      }}
    >
      {isLive ? <ArrivingWords text={label} /> : label}
      {isLive && <ShimmerSweep text={label} />}
    </span>
  );
  return (
    <div
      className="flex min-w-0 flex-col select-none"
      data-transcript-row={rowId}
      style={{ marginTop: gap }}
    >
      <button
        aria-expanded={onClick && !isJump ? (isOpen ?? false) : undefined}
        className={cn(
          "group/row -mx-1.5 flex h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-sm",
          onClick
            ? "cursor-default hover:bg-foreground/5"
            : "pointer-events-none",
        )}
        onClick={onClick}
        type="button"
      >
        {mark !== undefined && <ChatLineIcon>{mark}</ChatLineIcon>}
        {rollKey === undefined ? (
          words
        ) : (
          <RollingText className="min-w-0" rollKey={rollKey}>
            {words}
          </RollingText>
        )}
        {places}
        {right && (
          // Centered beside the larger label, the smaller type sits a pixel
          // above its baseline; the nudge sets the two on one line.
          <span className="flex shrink-0 translate-y-px items-center gap-2 text-xs text-faint-foreground tabular-nums empty:hidden">
            {right}
          </span>
        )}
        {onClick && !isJump && (
          <CaretRightIcon
            className={cn(
              "-ml-0.5 size-3 shrink-0 text-faint-foreground transition duration-150",
              isOpen && "rotate-90",
              isLive && !isOpen && "opacity-0 group-hover/row:opacity-100",
            )}
          />
        )}
      </button>
      {children}
    </div>
  );
}

/**
 * What a row's work touched: the apps and sites it reached, then the person's
 * files it read or changed, each new mark sliding in after the last as it
 * arrives. Those already there when the row is drawn stay put.
 */
export function Badges({
  apps: reached,
  files = [],
  imageModels = [],
  moreSites = 0,
  sites,
}: {
  apps: readonly string[];
  /** The person's files, by path. Those of one kind share its icon. */
  files?: readonly string[];
  /** The image models the work made images with, each wearing its maker's mark. */
  imageModels?: Turn["imageModels"];
  /** How many sites the work reached past those named, which the count adds. */
  moreSites?: number;
  sites: readonly string[];
}) {
  const isReduced = useReducedMotion();
  const appsBySlug = useAppsBySlug();
  const apps = appsReached(reached);
  // Files are put in kinds again once Material's icons arrive.
  useMaterialFileIconSprite();
  // A site of an app the row reached is left to the app's mark, which
  // already stands for it.
  const { icons, unread } = useSiteIcons(
    sites
      .filter(
        (site) => !apps.some((slug) => isSiteOf(site, appsBySlug.get(slug))),
      )
      .map((site) => `https://${site}`),
  );
  const { marks, past } = placeMarks({
    files: fileKinds(files).map(({ key, names }) => ({
      icon: <FileKindMark names={names} />,
      key,
      names,
    })),
    places: [
      ...apps.map((app) => ({
        icon: <AppChipIcon slug={app} />,
        key: app,
        names: [appsBySlug.get(app)?.title ?? appsBySlug.get(app)?.name ?? app],
      })),
      ...imageModels.map(({ model }) => ({
        icon: <ImageModelMark model={model} />,
        key: `image:${model}`,
        names: [imageModelName(model)],
      })),
      ...icons.map(({ hosts, url }) => ({
        icon: (
          <CountedMark count={hosts.length}>
            <Favicon
              className="size-3.5"
              tooltip={hosts.join(", ")}
              url={url}
            />
          </CountedMark>
        ),
        key: url,
        names: hosts,
      })),
    ],
    unread,
  });
  if (marks.length === 0) {
    return null;
  }
  const unnamed = unread > 0 ? 0 : moreSites;
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <AnimatePresence initial={false}>
        {marks.map(({ at, mark }) => (
          <motion.span
            animate={{ opacity: 1, x: 0 }}
            className={cn(
              "flex items-center",
              at >= MARKS_SHOWN.narrow && "@max-[480px]/transcript:hidden",
            )}
            initial={isReduced ? false : { opacity: 0, x: 4 }}
            key={mark.key}
          >
            {mark.icon}
          </motion.span>
        ))}
      </AnimatePresence>
      <PastCount
        className="@max-[480px]/transcript:hidden"
        names={past.wide}
        unnamed={unnamed}
      />
      <PastCount
        className="hidden @max-[480px]/transcript:inline"
        names={past.narrow}
        unnamed={unnamed}
      />
    </span>
  );
}

/** The files by the icon their names draw, in the order each first came up. */
function fileKinds(
  files: readonly string[],
): { key: string; names: string[] }[] {
  const kinds = new Map<string, string[]>();
  for (const file of files) {
    const name = shownName(file);
    const key = `file:${resolveFileTypeIcon(name).name}`;
    kinds.set(key, [...(kinds.get(key) ?? []), name]);
  }
  return [...kinds].map(([key, names]) => ({ key, names }));
}

/** The icon files of one kind share, naming them on hover. */
function FileKindMark({ names }: { names: readonly string[] }) {
  const label = listed(names);
  return (
    <CountedMark count={names.length}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span aria-label={label} className="flex" role="img">
            <FileTypeIcon className="size-3.5" fileName={names[0] ?? ""} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </CountedMark>
  );
}

/** How many more a line touched than it has marks for, naming them on hover. */
function PastCount({
  className,
  names,
  unnamed,
}: {
  className: string;
  names: readonly string[];
  /** How many more there are than `names`. */
  unnamed: number;
}) {
  const count = names.length + unnamed;
  return (
    count > 0 && (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className={cn(
              "ml-0.5 text-xs text-muted-foreground tabular-nums",
              className,
            )}
          >
            +{count}
          </span>
        </TooltipTrigger>
        <TooltipContent>{listed(names, unnamed)}</TooltipContent>
      </Tooltip>
    )
  );
}

/** The most names a tooltip lists before it counts the rest. */
const NAMES_LISTED = 12;

function listed(names: readonly string[], unnamed = 0): string {
  const rest = Math.max(names.length - NAMES_LISTED, 0) + unnamed;
  return rest > 0
    ? `${names.slice(0, NAMES_LISTED).join(", ")} and ${rest} more`
    : names.join(", ");
}

/**
 * An image model's maker's mark, named on hover. Instrument's alias, where no
 * served model was reported, wears OpenAI's mark, as its image card does.
 */
function ImageModelMark({ model }: { model: string }) {
  const name = imageModelName(model);
  const maker = model === OUR_MODELS.image.id ? "openai" : makerOfModel(model);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span aria-label={name} className="flex" role="img">
          {/* A maker no mark is known for draws the neutral glyph. */}
          <ModelMakerIcon author={maker ?? ""} className="size-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}

function toolOf(step: TurnStep): ToolName | undefined {
  return step.tool === "reasoning"
    ? undefined
    : (step.tool.slice("tool-".length) as ToolName);
}

/** A step that came to nothing, which wears the warning mark. */
function isWarned(step: TurnStep | undefined): boolean {
  return (
    step !== undefined &&
    (step.status === "failed" || step.blocked !== undefined)
  );
}

function StepMark({
  app,
  arrives = false,
  step,
  warns = isWarned(step),
}: {
  /** The app whose logo stands for the step in place of its tool's icon (`useLeadApp`). */
  app?: string | undefined;
  /** It takes the working mark's place, so it fades in rather than appearing. */
  arrives?: boolean;
  step: TurnStep | undefined;
  warns?: boolean;
}) {
  const tool = step && toolOf(step);
  const Icon = tool ? TOOL_ICONS[tool] : BrainIcon;
  const appsBySlug = useAppsBySlug();
  const lead = app === undefined ? undefined : appsBySlug.get(app);
  return (
    <span
      className={cn(
        "flex",
        arrives &&
          "animate-in duration-300 ease-out fade-in-0 zoom-in-75 motion-reduce:animate-none",
      )}
    >
      {warns ? (
        <WarningMark />
      ) : lead ? (
        <span aria-label={lead.title ?? lead.name} className="flex" role="img">
          <AccountIcon face={lead.face}>
            <AppIcon
              icon={lead.icon}
              name={lead.name}
              site={lead.site}
              size="sm"
            />
          </AccountIcon>
        </span>
      ) : (
        Icon && <Icon className="size-4" />
      )}
    </span>
  );
}

/** The apps some calls reached, each once, whichever of its connections (`asana.api`) each went through. */
function appsReached(names: readonly string[]): string[] {
  return [...new Set(names.map((name) => splitWay(name).app))];
}

/**
 * The app whose logo leads a step's line, the first it reached, and the rest,
 * which stay after its words. None leads a line whose mark says something of
 * its own (it is working, it came to nothing), nor does an app the window
 * doesn't know, which has no logo.
 */
function useLeadApp(
  reached: readonly string[],
  isMarkTaken: boolean,
): { lead: string | undefined; rest: readonly string[] } {
  const appsBySlug = useAppsBySlug();
  const apps = appsReached(reached);
  const [first] = apps;
  return isMarkTaken || first === undefined || !appsBySlug.has(first)
    ? { lead: undefined, rest: apps }
    : { lead: first, rest: apps.slice(1) };
}

/**
 * An activity: while it works the line with its clock and a line under it
 * saying what it is at (`liveDetail`), and once done a quiet line opening onto its calls. Only
 * the one working has a clock. One a blocked step ended the turn in opens by
 * itself, to what blocked it.
 */
export function ActivityRowView({
  chatId,
  isLive,
  isSummarizing = false,
  row,
  thought,
}: {
  chatId: ChatId;
  isLive: boolean;
  /** A summary of the conversation is being written before the next call. */
  isSummarizing?: boolean;
  row: ActivityRow;
  /** The thought going on, which the row's own steps leave out. */
  thought?: TurnStep;
}) {
  const [chosenOpen, setIsOpen] = useKeptOpen(`activity:${row.id}`);
  const isOpen = chosenOpen ?? row.endsBlocked ?? false;
  const [hasWorked, setHasWorked] = useState(isLive);
  if (isLive && !hasWorked) {
    setHasWorked(true);
  }
  const isReduced = useReducedMotion();
  const releaseAutoScroll = useReleaseAutoScroll();
  const now = useTicking(isLive);
  const steps = row.steps.filter((step) => step.tool !== "reasoning");
  const current = row.steps.findLast((step) => step.explanation !== undefined);
  const lastStep = steps.at(-1);
  const counts = countsLine(row.counts);
  const opened = thought ? [...row.steps, thought] : row.steps;
  // Its line is its one call's own, so it opens straight onto that call.
  const isOneCall = opened.length === 1 && !(row.title && isWarned(opened[0]));
  const warns =
    steps.some((step) => step.blocked) || (isOneCall && isWarned(lastStep));
  const { lead, rest } = useLeadApp(row.apps, isLive || warns);
  const label =
    isLive && !lastStep ? (row.title ?? "Thinking") : activityLine(row);
  // A row that has just come settles on its first words without a roll, its
  // name arriving included, since it has only just moved into place; after
  // that a new call in a row the agent didn't name rolls it on. A name that
  // arrives later keeps the key it found, so the words change without a roll.
  const unnamedKey =
    row.title === undefined && steps.length > 1
      ? (lastStep?.metadata.id ?? "settled")
      : "settled";
  const [rollKey, setRollKey] = useState(unnamedKey);
  if (row.title === undefined && unnamedKey !== rollKey) {
    setRollKey(unnamedKey);
  }
  return (
    <RowLine
      isLive={isLive}
      isOpen={isOpen}
      label={label}
      mark={
        isLive ? (
          <WorkingMark />
        ) : (
          <StepMark
            app={lead}
            arrives={hasWorked}
            step={lastStep}
            warns={warns}
          />
        )
      }
      onClick={() => {
        releaseAutoScroll();
        setIsOpen(!isOpen);
      }}
      places={<Badges apps={rest} files={row.files} sites={row.sites} />}
      right={
        <>
          {counts && <span>{counts}</span>}
          {isLive && (
            <span>{formatElapsed(now - row.startedAt.getTime())}</span>
          )}
        </>
      }
      rollKey={isLive ? rollKey : undefined}
    >
      {/* Folds away as the work finishes, so what is under the row moves up
          on the turn's curve rather than jumping a line. */}
      <AnimatePresence initial={false}>
        {isLive && (
          <motion.span
            className="ml-6 block h-4 truncate text-xs text-faint-foreground"
            exit={{ height: 0, marginBottom: 0, marginTop: 0, opacity: 0 }}
            // Drawn up under the words, whose own line is taller than they are.
            style={{ marginBottom: 5, marginTop: -3 }}
            transition={isReduced ? { duration: 0 } : FOLD_TRANSITION}
          >
            <LiveDetail
              detail={liveDetail(label, current, lastStep, isSummarizing)}
            />
          </motion.span>
        )}
      </AnimatePresence>
      {isOpen && (
        // The room under it is its own: the next line would touch it otherwise.
        <div className="mt-1 mb-2 ml-6">
          {isOneCall && opened[0] ? (
            <StepDetail chatId={chatId} step={opened[0]} />
          ) : (
            <div className="flex flex-col">
              {foldedActivityLines(row).lines.map((line, index, lines) =>
                line.kind === "words" ? (
                  <FoldedWords
                    chatId={chatId}
                    gap={openedLineGap(lines[index - 1], line)}
                    key={line.part.metadata.id}
                    part={line.part}
                  />
                ) : (
                  <StepRow
                    chatId={chatId}
                    gap={openedLineGap(lines[index - 1], line)}
                    key={line.step.metadata.id}
                    // The row's own line already names its one call.
                    {...(row.steps.length > 1 && { label: line.label })}
                    opensByItself={row.endsBlocked && line.step === lastStep}
                    step={line.step}
                  />
                ),
              )}
              {thought && (
                <StepRow
                  chatId={chatId}
                  key={thought.metadata.id}
                  step={thought}
                />
              )}
            </div>
          )}
        </div>
      )}
    </RowLine>
  );
}

type OpenedLine = ReturnType<typeof foldedActivityLines>["lines"][number];

const kindOf = (line: OpenedLine): RowKind =>
  line.kind === "words" ? "words" : "line";

/** The gap over a line of an opened activity, none over its first. */
const openedLineGap = (above: OpenedLine | undefined, line: OpenedLine) =>
  above ? openedGapBetween(kindOf(above), kindOf(line)) : 0;

/** What an activity's lines are at the edges of its row in opened work. */
export function openedActivityEdges(
  row: ActivityRow,
): Exclude<RowEdges, "nothing"> {
  const { heading, lines } = foldedActivityLines(row);
  const [first] = lines;
  const last = lines.at(-1);
  return {
    bottom: last ? kindOf(last) : "line",
    top: first && heading === undefined ? kindOf(first) : "line",
  };
}

/**
 * An activity in an opened Worked row: its name as a quiet heading over its
 * calls, listed flat at the heading's own edge, so the fold steps right only
 * once however its work was grouped. A run the agent didn't name has no
 * heading, since it would only repeat its call, and a named activity of one
 * call is that call's row under the activity's name, opening onto its card.
 * Its words are `foldedActivityLines`, which a chat's find counts too.
 */
export function FoldedActivityView({
  chatId,
  row,
}: {
  chatId: ChatId;
  row: ActivityRow;
}) {
  const counts = countsLine(row.counts);
  const { heading, lines } = foldedActivityLines(row);
  return (
    <div className="flex min-w-0 flex-col">
      {heading !== undefined && (
        <p className="flex h-7 min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{heading}</span>
          {counts && (
            <span className="shrink-0 text-faint-foreground">{counts}</span>
          )}
        </p>
      )}
      {lines.map((line, index) =>
        line.kind === "words" ? (
          <FoldedWords
            chatId={chatId}
            gap={
              index === 0 && heading !== undefined
                ? openedGapBetween("line", "words")
                : openedLineGap(lines[index - 1], line)
            }
            key={line.part.metadata.id}
            part={line.part}
          />
        ) : (
          <StepRow
            chatId={chatId}
            gap={openedLineGap(lines[index - 1], line)}
            key={line.step.metadata.id}
            label={line.label}
            step={line.step}
          />
        ),
      )}
    </div>
  );
}

/**
 * The line under a working activity, there for as long as it works so the row
 * keeps one height, its words changing in place: the current call's
 * explanation, or what the call in flight is doing, or Thinking between calls,
 * or that a summary of the conversation is being written. Never the row's own
 * label again.
 */
function liveDetail(
  label: string,
  current: TurnStep | undefined,
  lastStep: TurnStep | undefined,
  isSummarizing: boolean,
): { lines?: number; words?: string } {
  const tool = lastStep && toolOf(lastStep);
  const isRunning =
    lastStep?.status === "running" || lastStep?.status === "writing";
  if (isSummarizing && !isRunning) {
    return { words: SUMMARIZING_LINE };
  }
  const said = [
    current?.explanation,
    tool && isRunning ? getToolStreamingLabel(tool) : undefined,
  ].find((words) => words !== undefined && words !== label);
  // A file written with no card to watch it on says how far it has got.
  const lines =
    isRunning && lastStep.shows?.kind === "file"
      ? lastStep.shows.lines
      : undefined;
  if (lines !== undefined) {
    return { lines, words: said };
  }
  return { words: said ?? (isRunning ? "Working" : "Thinking") };
}

/**
 * `liveDetail` drawn: its words fade in as they change, and a file's line
 * count beside them changes in place, since a new count with every chunk
 * would otherwise fade the whole line in again.
 */
function LiveDetail({
  detail: { lines, words },
}: {
  detail: ReturnType<typeof liveDetail>;
}) {
  return (
    <>
      {words !== undefined && <ArrivingWords text={words} />}
      {lines !== undefined && (
        <span className="tabular-nums">
          {words === undefined ? "" : " · "}
          {lines.toString()} {lines === 1 ? "line" : "lines"}
        </span>
      )}
    </>
  );
}

function StepRow({
  chatId,
  gap = 0,
  label,
  opensByItself = false,
  step,
}: {
  chatId: ChatId;
  /** The space over it, where it isn't the first of its list. */
  gap?: number;
  label?: string;
  opensByItself?: boolean;
  step: TurnStep;
}) {
  const [chosenOpen, setIsOpen] = useKeptOpen(`step:${step.metadata.id}`);
  const isOpen = chosenOpen ?? opensByItself;
  const releaseAutoScroll = useReleaseAutoScroll();
  const { lead, rest } = useLeadApp(
    [...new Set((step.facts?.apps ?? []).map((call) => call.app))],
    isWarned(step),
  );
  return (
    <RowLine
      gap={gap}
      isOpen={isOpen}
      label={label ?? stepLine(step)}
      mark={<StepMark app={lead} step={step} />}
      onClick={() => {
        releaseAutoScroll();
        setIsOpen(!isOpen);
      }}
      places={
        <Badges
          apps={rest}
          files={step.files}
          sites={[
            ...new Set([...(step.sites ?? []), ...(step.facts?.hosts ?? [])]),
          ]}
        />
      }
      rowId={step.metadata.id}
    >
      {isOpen && (
        <div className="mt-1 mb-2 has-data-step-words:ml-6">
          <StepDetail chatId={chatId} step={step} />
        </div>
      )}
    </RowLine>
  );
}

/**
 * What an opened step shows: what blocked it, else, read whole, a call's card
 * or a thought's words.
 */
export function StepDetail({
  chatId,
  step,
}: {
  chatId: ChatId;
  step: TurnStep;
}) {
  return step.blocked ? (
    <StepSentence
      action={
        step.blocked.inSettings && (
          <Button
            onClick={() => {
              openSettings({ tab: "Permissions" });
            }}
            size="xs"
            variant="secondary"
          >
            Open Permissions
          </Button>
        )
      }
    >
      {step.blocked.why}
    </StepSentence>
  ) : (
    <StepPartDetail chatId={chatId} step={step} />
  );
}

function StepPartDetail({ chatId, step }: { chatId: ChatId; step: TurnStep }) {
  const { onRetry } = use(TranscriptActionsContext);
  const part = useStepPart(step, true);
  if (!part) {
    return (
      <p className="py-1 text-xs text-muted-foreground">Opening the call…</p>
    );
  }
  if (part.type === "reasoning") {
    return (
      <SessionMarkdown
        assetVersion={part.metadata.id}
        chatId={chatId}
        className={cn("w-full", THOUGHT_PROSE)}
        isStreaming={part.state === "streaming"}
        markdown={thoughtText(part.text)}
      />
    );
  }
  const counts = countsLine(step.facts?.counts ?? []);
  const apps = [...new Set((step.facts?.apps ?? []).map((call) => call.app))];
  return (
    <>
      <ToolCallBody chatId={chatId} onRetry={onRetry} part={part} />
      {/* What the call did in the apps it reached, as its row counts it. */}
      {counts && (
        <p className="mt-1.5 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <Badges apps={apps} sites={[]} />
          <span className="text-faint-foreground">{counts}</span>
        </p>
      )}
    </>
  );
}

/**
 * What the agent said between steps, in an opened activity or Worked row: at a
 * step label's size, a shade stronger than one and weaker than the reply, so
 * the fold reads as one list rather than replies between its rows.
 */
export function FoldedWords({
  chatId,
  gap = 0,
  part,
}: {
  chatId: ChatId;
  /** The space over it, where it isn't the first of its list. */
  gap?: number;
  part: SessionMessagePart.TextPart;
}) {
  return (
    <div style={{ marginTop: gap }}>
      <SessionMarkdown
        assetVersion={part.metadata.id}
        chatId={chatId}
        className="w-full leading-5.5 opacity-80"
        markdown={part.text}
      />
    </div>
  );
}
