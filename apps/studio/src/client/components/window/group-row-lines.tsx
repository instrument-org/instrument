import { visitIdOf } from "@/shared/window/tab-history";
import { CountedMark } from "@/client/components/counted-mark";
import { type WindowTab } from "@/shared/window/window-tab";
import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { ShimmerSweep } from "@/client/components/shimmer-sweep";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { cn } from "@/client/lib/utils";
import { extensionOf } from "@/shared/rendered-kinds";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { XIcon } from "@phosphor-icons/react/X";
import {
  type ChatId,
  parseBrowserTargetId,
} from "@instrument-org/workspace/client";
import { type ReactNode, useState } from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { chatBadgeOf, isAtWork, WorkingMark } from "./chat-mark";
import { ProjectWords } from "./chat-row";
import { ChatTime } from "./chat-time";
import { type Chat, type Project } from "./chats";
import { ProjectMark } from "./project-mark";
import { FadeTitle } from "./fade-title";
import {
  MediaMarkIcon,
  mediaMarkOf,
  soundOf,
  usePageMedia,
  useSetPagesMuted,
} from "./page-media-mark";
import { BusyPageMark, isAnyBusy, useBusyPages } from "./page-busy-mark";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { SpeakerSlashIcon } from "@phosphor-icons/react/SpeakerSlash";
import { leadTabOf, type RowSides } from "./group-leads";
import { RowActionBar } from "./row-action-bar";
import { type RowAction } from "./row-shell";
import { type RowLines, siteOf, tabsBesideLead } from "./row-lines";
import {
  DRAFT_INK,
  isPageOfWell,
  ROW_HEIGHT_GLIDE,
  TabMark,
  TONE_INK,
  useRowLines,
  useRowSources,
} from "./row-half";
import { NewTabGlyph, screenIdentity } from "./screen-presentation";
import { chatOfTab, draftOfTab } from "@/shared/window/tab-model";
import { useTaskTitles } from "./task-titles";

/** How many marks a row draws after its title. */
const MOST_MARKS = 5;

/**
 * A sidebar row in a short window is one line, so more groups fit: its two
 * lines lay out as one (`contents`), the title first, then the other tabs'
 * marks, then the controls at the row's end. The words under the title are
 * left out, all but the word that a page failed or a task stopped, which no
 * mark says; a stopped chat's badge says it. The title of a chat at work
 * shimmers as its line does. A group's name is left out with them.
 */
const ONE_LINE_ROW =
  "short:in-data-group-list:h-auto short:in-data-group-list:min-h-6 short:in-data-group-list:flex-row short:in-data-group-list:items-center short:in-data-group-list:justify-start short:in-data-group-list:gap-2 short:in-data-group-list:[&_[data-row-end]]:order-1";
const ONE_LINE_PART = "short:in-data-group-list:contents";
const ONE_LINE_HIDDEN = "short:in-data-group-list:hidden";

/** The tabs that wear the same mark, wherever each sits, drawn once with their count. */
interface MarkRun {
  count: number;
  key: string;
  tab: WindowTab;
}

/**
 * A tab group's row as two lines of a fixed height. The first is the lead
 * tab's mark and title, with the X that closes the whole group at its end
 * under the pointer; the second is what the lead tab says, in words under its
 * title, then every other tab's mark at the line's far end, in tab order
 * whichever side each is in. No mark stands under the lead tab's, only how long
 * its chat has stood where it does, in a row that shows times (`isTimeShown`). The
 * lead tab is the group's first chat, else the left side's tab in front
 * when the group was last left (`leadTabOf`), so a group with a chat goes by
 * that chat wherever it sits, and a new tab leads only a group of new tabs.
 * A new tab's title is the words typed in it, with nothing under it. Tabs that wear the
 * same mark (five pages of one site, three wireframes), wherever each sits,
 * are one mark and their count, standing where the first of them would, and a tab on the very thing the lead tab is
 * on (one file open twice, a second new tab) has none. Only the first few marks are drawn, so
 * a group of many tabs still shows its title. While any chat in the group
 * works, one mark is a spinner (`spinningTabOf`).
 * A row whose lead chat is filed under a project its place in the sidebar
 * doesn't show (`shownProject`) opens its second line with that project's
 * name in its ink, as a chat row in the side panel names its project; a
 * one-line row has the project's mark after the title instead.
 * A group with a name (`GroupOwn.name`) shows it on the second line as a
 * gray filled chip, set apart from a folder path without a color, which in
 * the sidebar means a project; it stands in place of the lead tab's folders,
 * site, or a chat's line. While the person names the group, the field for it (`nameField`) stands there.
 * A named group whose one tab is a new chat on a draft is one line, its
 * name alone; the draft's words show in the box once it is opened.
 * A row that can be pinned (`pin`) shows Pin just before the X under the
 * pointer, the X keeping the line's end; a pinned row has no X and wears a
 * filled pin at the line's end, at rest and under the pointer alike, and
 * the filled pin is the one that unpins.
 * A pin that changes presses in or lifts out (`pin-in`, `pin-out`) wherever
 * it shows.
 */
export function GroupRowLines({
  chatTitles,
  close,
  end,
  held,
  isCloseShown = false,
  isTimeShown = false,
  name,
  nameField,
  pin,
  shownProject,
  sides,
  titleField,
  titleRanges = null,
  well,
}: {
  chatTitles: Map<ChatId, string>;
  close?: Pick<RowAction, "chord" | "label" | "run"> | undefined;
  /** What stands at the first line's end. */
  end?: ReactNode;
  /** The tab held for the group to go by (`GroupOwn.lead`); none for one that is not open. */
  held?: string | undefined;
  isCloseShown?: boolean;
  /** Whether the lead chat's time stands under its mark (`ChatTime`). */
  isTimeShown?: boolean;
  /** The name the group was given (`GroupOwn.name`). */
  name?: string | undefined;
  /** The field the person names the group in, shown in place of the second line while they do. */
  nameField?: ReactNode;
  /** Whether the group is pinned, what pins or unpins it, and what its button is called where that is not the group's own pin. */
  pin?: { isPinned: boolean; label?: string; run: () => void } | undefined;
  /** The project the lead chat is filed under, where the row's place doesn't show it (`rowShownProject`). */
  shownProject?: Project | undefined;
  sides: RowSides;
  /** The field the person renames the lead chat in, shown in place of the title while they do. */
  titleField?: ReactNode;
  /** What a search matched in the title. */
  titleRanges?: null | number[];
  /** The project whose well the row sits in: a page of it reads as a new tab, its mark the new tab's glyph. */
  well?: string | undefined;
}) {
  const appsBySlug = useAppsBySlug();
  const taskTitles = useTaskTitles();
  const { chats } = useRowSources();
  const media = usePageMedia();
  const lead = leadTabOf(sides, held);
  const targets = sides.flatMap((side) =>
    side.tabs.flatMap((tab) => {
      const target =
        tab.kind === "page" ? parseBrowserTargetId(visitIdOf(tab)) : null;
      return target ? [target] : [];
    }),
  );
  // What any of the group's pages plays, at the first line's end at rest;
  // under the pointer, its speaker mutes or unmutes them all.
  const mediaMark = mediaMarkOf(media, targets);
  // Any of the group's pages that keeps using a lot of CPU, before the
  // speaker, at rest and under the pointer alike, so its tooltip can be read.
  const isBusy = isAnyBusy(useBusyPages(), targets);
  const sound = soundOf(media, targets);
  const setPagesMuted = useSetPagesMuted();
  const leadLines = useRowLines(lead, chatTitles, well);
  const pinMotion = usePinMotion(pin?.isPinned ?? false);
  const isNamedDraft = leadsWithName(name, sides);
  const lines: RowLines =
    name === undefined
      ? leadLines
      : isNamedDraft
        ? { line: "", strong: false, title: name, tone: "quiet" }
        : {
            isDraft: leadLines.isDraft,
            line: name,
            strong: leadLines.strong,
            title: leadLines.title,
            tone: "quiet",
          };
  const keyOf = (tab: WindowTab): string => {
    if (tab.kind === "page") {
      const path = hostPathOfFileUrl(tab.url);
      return path === undefined
        ? `site:${siteOf(tab.url ?? tab.openedUrl)}`
        : `file:${extensionOf(path)}`;
    }
    const { location } = screenIdentity(tab.href, {
      appsBySlug,
      chatTitles,
      taskTitles,
    });
    if (location.kind === "file") {
      return `file:${extensionOf(location.path)}`;
    }
    return location.kind === "chat" ? `chat:${tab.id}` : location.kind;
  };
  const runsOf = (tabs: readonly WindowTab[]) =>
    tabs.reduce<MarkRun[]>((runs, tab) => {
      const key = keyOf(tab);
      const run = runs.find((each) => each.key === key);
      if (run) {
        run.count += 1;
      } else {
        runs.push({ count: 1, key, tab });
      }
      return runs;
    }, []);
  const chatOf = (chatId: ChatId | undefined) =>
    chats.find((each) => each.id === chatId);
  const spinning = spinningTabOf(
    lead,
    sides.flatMap((side) => side.tabs),
    (tab) => chatOf(chatOfTab(tab)),
  );
  const markOf = (tab: WindowTab) => {
    const isWorking = tab.id === spinning?.id;
    if (isWorking && chatOfTab(tab) === undefined) {
      return <WorkingMark />;
    }
    return isPageOfWell(tab, well) ? (
      <NewTabGlyph />
    ) : (
      <TabMark
        appsBySlug={appsBySlug}
        chatTitles={chatTitles}
        isWorking={isWorking}
        tab={tab}
      />
    );
  };
  const others = runsOf(
    tabsBesideLead(
      sides.flatMap((side) => side.tabs),
      lead,
    ),
  ).slice(0, MOST_MARKS);
  const otherMarks = others.length > 0 && (
    <span
      className={cn(
        "ml-auto flex shrink-0 items-center gap-1 text-foreground/65",
        // The last 14px mark centered under the X, a 16px mark in a 24px control.
        close && "pr-1.25",
      )}
    >
      {others.map((run) => (
        // A badge reaches 5px past its mark, so the next one stands clear.
        <span
          className={cn(
            "flex shrink-0",
            chatBadgeOf(chatOf(chatOfTab(run.tab))) && "not-last:mr-1",
          )}
          key={run.tab.id}
        >
          <CountedMark count={run.count}>{markOf(run.tab)}</CountedMark>
        </span>
      ))}
    </span>
  );
  const leadChat = chatOf(chatOfTab(lead));
  // Under a spinner that is another chat's, the lead's own time would read as
  // how long that one has worked.
  const isTimeOfMark = spinning?.id !== lead.id || isAtWork(leadChat);
  const isNameShown = name !== undefined && !isNamedDraft;
  // A one-line row has no line to say its lead chat is at work, so there the
  // title shimmers. Under a name the mark says it.
  const isTitleAtWork =
    !nameField && !titleField && !isNameShown && lines.tone === "work";
  const hasSecondLine = Boolean(
    lines.line !== "" || otherMarks || nameField || shownProject,
  );
  return (
    <div
      className={cn(
        "flex h-10 min-w-0 flex-1 basis-0 flex-col justify-center",
        // The sidebar's row is a column, where the half is as tall as its
        // least height: the lines' own, which the glide moves.
        hasSecondLine
          ? "in-data-group-list:min-h-10"
          : "in-data-group-list:min-h-5",
        ROW_HEIGHT_GLIDE,
        // The field a group is named in keeps its own line.
        !nameField && ONE_LINE_ROW,
      )}
      data-row-half=""
    >
      <div
        className={cn(
          "flex h-5 min-w-0 items-center gap-2",
          !nameField && ONE_LINE_PART,
        )}
      >
        <span className="grid w-4 shrink-0 place-items-center text-foreground/65">
          {markOf(lead)}
        </span>
        {titleField ?? (
          <FadeTitle
            className={cn(
              "min-w-0 flex-1 text-[13px] leading-5",
              // The title at work stands in its place.
              isTitleAtWork && ONE_LINE_HIDDEN,
              lines.strong
                ? "font-semibold text-foreground"
                : cn(
                    "font-medium",
                    lines.isDraft ? DRAFT_INK : "text-foreground/85",
                  ),
            )}
          >
            <FuzzyHighlight ranges={titleRanges} text={lines.title} />
          </FadeTitle>
        )}
        {isTitleAtWork && (
          <FadeTitle
            className={cn(
              "shiny-text hidden min-w-0 flex-1 text-[13px] leading-5 [--shimmer-base:var(--muted-foreground)] short:in-data-group-list:block",
              lines.strong ? "font-semibold" : "font-medium",
            )}
          >
            {lines.title}
            <ShimmerSweep text={lines.title} />
          </FadeTitle>
        )}
        {isBusy && (
          <BusyPageMark className="-my-0.5 size-6" iconClassName="size-4" />
        )}
        {close && (
          <RowActionBar
            actions={[
              ...(sound
                ? [
                    {
                      icon: sound.mutes ? (
                        <SpeakerHighIcon />
                      ) : (
                        <SpeakerSlashIcon />
                      ),
                      id: "sound",
                      label: sound.mutes
                        ? "Mute Tab Group"
                        : "Unmute Tab Group",
                      run: () => {
                        setPagesMuted(sound.targetIds, sound.mutes);
                      },
                    },
                  ]
                : []),
              ...(pin
                ? [
                    {
                      icon: (
                        <PushPinIcon
                          className={pinMotion.className}
                          onAnimationEnd={pinMotion.onEnd}
                          weight={pin.isPinned ? "fill" : undefined}
                        />
                      ),
                      id: "pin",
                      label:
                        pin.label ??
                        (pin.isPinned ? "Unpin Tab Group" : "Pin Tab Group"),
                      run: pin.run,
                    },
                  ]
                : []),
              // A pinned row has no X, so its pin keeps its place on hover:
              // unpinning comes first, or the row's menu closes it.
              ...(pin?.isPinned
                ? []
                : [
                    {
                      chord: close.chord,
                      icon: <XIcon />,
                      id: "close",
                      label: close.label,
                      run: close.run,
                    },
                  ]),
            ]}
            isHeld={isCloseShown}
            resting={
              (mediaMark || pin?.isPinned) && (
                // Spaced as the controls are, so the speaker and the pin stay
                // put as they turn into them.
                <span className="flex items-center gap-0.5">
                  {mediaMark && (
                    // A 24px box as the pin's, which it stands before.
                    <span className="-my-0.5 grid size-6 place-items-center text-foreground/45">
                      <MediaMarkIcon className="size-4" mark={mediaMark} />
                    </span>
                  )}
                  {pin?.isPinned && (
                    // In the X's place, a 24px box as a starred chat's star is.
                    <span className="-my-0.5 grid size-6 place-items-center text-foreground/45">
                      <PushPinIcon
                        aria-label="Pinned"
                        className={cn("size-4", pinMotion.className)}
                        onAnimationEnd={pinMotion.onEnd}
                        role="img"
                        weight="fill"
                      />
                    </span>
                  )}
                </span>
              )
            }
          />
        )}
        {end}
      </div>
      {hasSecondLine && (
        <div
          className={cn(
            "relative flex h-5 min-w-0 items-center gap-2 pl-6 text-[12px] leading-5",
            !nameField && ONE_LINE_PART,
          )}
        >
          {isTimeShown && leadChat && isTimeOfMark && (
            <ChatTime chat={leadChat} className={ONE_LINE_HIDDEN} />
          )}
          {!nameField && shownProject && (
            <>
              <span className={cn("flex shrink-0", ONE_LINE_HIDDEN)}>
                <ProjectWords project={shownProject} />
              </span>
              <span
                aria-label={shownProject.name}
                className="hidden shrink-0 short:in-data-group-list:flex"
                role="img"
                title={shownProject.name}
              >
                <ProjectMark project={shownProject} size="sm" />
              </span>
            </>
          )}
          {nameField ??
            (isNameShown ? (
              <span className={cn("flex min-w-0", ONE_LINE_HIDDEN)}>
                <span className="min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70">
                  {name}
                </span>
              </span>
            ) : (
              lines.line !== "" && (
                <span
                  className={cn(
                    "flex min-w-0",
                    lines.tone === "fail" && chatOfTab(lead) === undefined
                      ? "short:in-data-group-list:shrink-0"
                      : ONE_LINE_HIDDEN,
                  )}
                >
                  <SecondLine lines={lines} />
                </span>
              )
            ))}
          {otherMarks}
        </div>
      )}
    </div>
  );
}

/**
 * The tab of a group's row whose mark is the spinner: one for the whole group
 * while any chat in it works, the other marks staying still. It is the lead's,
 * whichever chat works, unless the lead chat has a badge (it asks, or it
 * stopped), which the spinner would cover: then it is the first working
 * chat's own. The one place that puts a spinner on a mark beside the lead's.
 */
function spinningTabOf(
  lead: WindowTab,
  tabs: readonly WindowTab[],
  chatOf: (tab: WindowTab) => Chat | undefined,
): undefined | WindowTab {
  const working = tabs.find((tab) => isAtWork(chatOf(tab)));
  return working && chatBadgeOf(chatOf(lead)) === undefined ? lead : working;
}

/**
 * Whether a named group's row is its name alone: a group that is one new
 * chat on a draft.
 */
export function leadsWithName(
  name: string | undefined,
  sides: RowSides,
): name is string {
  const tabs = sides.flatMap((side) => side.tabs);
  const [only] = tabs;
  return (
    name !== undefined &&
    tabs.length === 1 &&
    only !== undefined &&
    draftOfTab(only) !== undefined
  );
}

/**
 * How a row's pin moves as it is pinned or unpinned: pressed in or lifted
 * out once, and still as the row first draws.
 */
function usePinMotion(isPinned: boolean) {
  const [was, setWas] = useState(isPinned);
  const [moving, setMoving] = useState<"pin-in" | "pin-out">();
  if (isPinned !== was) {
    setWas(isPinned);
    setMoving(isPinned ? "pin-in" : "pin-out");
  }
  return {
    className: moving,
    onEnd: () => {
      setMoving(undefined);
    },
  };
}

/** A row's second line in words, fading out at its end when it runs long, as the title does. */
function SecondLine({ lines }: { lines: RowLines }) {
  if (lines.line === "") {
    return null;
  }
  if (lines.tone === "work") {
    return (
      <FadeTitle className="shiny-text min-w-0 [--shimmer-base:var(--muted-foreground)]">
        {lines.line}
        <ShimmerSweep text={lines.line} />
      </FadeTitle>
    );
  }
  return lines.trail && lines.trail.length > 1 ? (
    <TrailLine className={TONE_INK[lines.tone]} trail={lines.trail} />
  ) : (
    <FadeTitle className={cn("min-w-0", TONE_INK[lines.tone])}>
      {lines.line}
    </FadeTitle>
  );
}

/**
 * The folders to a place on one line, keeping the nearest. Laid out from the
 * last folder back, so one that does not fit wraps out of sight whole, with
 * every folder before it.
 */
function TrailLine({
  className,
  trail,
}: {
  className?: string;
  trail: readonly string[];
}) {
  const last = trail.length - 1;
  return (
    <span className="flex min-w-0">
      <span className="sr-only">{trail.join(" › ")}</span>
      <span
        aria-hidden
        className={cn(
          "flex h-5 min-w-0 flex-row-reverse flex-wrap justify-end overflow-hidden",
          className,
        )}
      >
        {trail
          .map((name, index) =>
            index === last ? (
              <FadeTitle className="max-w-full" key={index}>
                {name}
              </FadeTitle>
            ) : (
              <span className="max-w-full shrink-0 whitespace-pre" key={index}>
                {`${name} › `}
              </span>
            ),
          )
          .toReversed()}
      </span>
    </span>
  );
}
