import {
  type TranscriptSurface,
  TranscriptSurfaceContext,
} from "@/client/components/transcript/surface";
import {
  type TranscriptRecords,
  TranscriptRecordsContext,
} from "@/client/components/transcript/transcript-data";
import { Stage } from "@/client/components/transcript/stage/stage";
import { StageContext } from "@/client/components/transcript/stage/stage-context";
import { Transcript } from "@/client/components/transcript/transcript";
import { TranscriptScrollContext } from "@/client/components/transcript-scroll-context";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Label } from "@/client/components/ui/label";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/client/components/ui/message-scroller";
import { Switch } from "@/client/components/ui/switch";
import { TOOL_ICONS } from "@/client/lib/tool-display";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  ChatIdSchema,
  type ChildTask,
  getToolNameByType,
  type DeveloperNote,
  type DeveloperNoteBody,
  latestStepIn,
  type PersonFiles,
  PersonFilesReader,
  type SessionMessagePart,
  type StoreId,
  taskSlices,
  type TranscriptMessage,
  instructionsChanges,
  transcriptMessage,
  turnsOf,
} from "@instrument-org/workspace/client";
import { type Icon } from "@phosphor-icons/react";
import { ArticleIcon } from "@phosphor-icons/react/Article";
import { BrainIcon } from "@phosphor-icons/react/Brain";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { SkipBackIcon } from "@phosphor-icons/react/SkipBack";
import { SkipForwardIcon } from "@phosphor-icons/react/SkipForward";
import { UserIcon } from "@phosphor-icons/react/User";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useAtom } from "jotai";
import {
  createContext,
  Profiler,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { z } from "zod";

import { buildFrames, type Frame } from "../-transcript/frames";
import {
  chatFrames,
  lastTurns,
  messagesAsOfNow,
  readOnlyClient,
} from "../-transcript/replay";
import { ReplayPicker } from "../-transcript/replay-picker";
import { RowInspector } from "../-transcript/row-inspector";
import { type DebugScenario, scenarios } from "../-transcript/scenarios";
import {
  arrivalAtom,
  autoScrollAtom,
  developerModeAtom,
  rateAtom,
  replayAtom,
  showsBottomEdgeAtom,
  speedAtom,
  SPEEDS,
} from "../-transcript/settings";
import {
  frameAt,
  frameTimes,
  PROFILES,
  RATES,
  recordedTimes,
} from "../-transcript/timing";
import { TranscriptEdgeOverlay } from "../-transcript/transcript-edge";
import { usePlaybackKeys } from "../-transcript/use-playback-keys";
import { useScrollTrace } from "../-transcript/use-scroll-trace";
import { useTranscriptEdge } from "../-transcript/use-transcript-edge";

const searchSchema = z.object({
  chat: ChatIdSchema.optional(),
  scenario: z.string().optional(),
});

export const Route = createFileRoute("/debug/components/transcript")({
  component: RouteComponent,
  head: () => ({
    meta: [{ title: "Debug transcript" }],
  }),
  validateSearch: searchSchema,
});

// A scenario's frames, stamped so its last one happens as the page opens: a row
// that has not finished measures itself against the wall clock, and a turn folds
// a few seconds after its last event. So a settled scenario folds right after it
// lands, as it would, and an earlier frame has the time a real one would have had.
function framesOf(
  script: DebugScenario["script"],
  chunkWords?: number,
): Frame[] {
  const startedAt = Date.now();
  const first = buildFrames(script, startedAt, chunkWords).at(-1)?.messages;
  const lastAt = first?.at(-1)?.metadata.createdAt.getTime() ?? startedAt;
  return buildFrames(script, startedAt - (lastAt - startedAt), chunkWords);
}

// One timeline row, in pixels. The list turns scroll position into a frame by
// this number alone, so it has to stay the row's own height (`h-7`).
const ROW_HEIGHT = 28;

// How far a wheel has to travel before the timeline moves on. No single event
// ever moves more than one frame, so a mouse, whose every notch is one large
// event, steps once per notch; a trackpad, which sends a stream of small ones,
// still runs as fast as it is pushed.
const WHEEL_STEP = 24;

const DEBUG_CHAT = ChatIdSchema.parse("debug-transcript");

/**
 * Where a path a call named is on this computer, for a chat that has no
 * folder: an absolute path as it was, and one in the chat's folder under a
 * stand-in for it. Absolute, since what a card asks the app about its file
 * has to be; nothing is there, so a card draws the file and no preview.
 */
function standInHostPath(path: string): string {
  return path.startsWith("/") || /^[a-z]:[\\/]/i.test(path)
    ? path
    : `/${DEBUG_CHAT}/${path.replace(/^\.\//, "")}`;
}

/** The icon and wording one frame gets in the timeline: what the step did. */
function describe(frame: Frame): { icon: Icon; name: string } {
  const { mark } = frame;
  switch (mark.kind) {
    case "call": {
      const toolName = mark.toolType
        ? getToolNameByType(mark.toolType)
        : undefined;
      const tool = toolName ?? "tool";
      const [field, said] = splitDetail(mark.detail);
      return {
        icon: (toolName ? TOOL_ICONS[toolName] : undefined) ?? DotsThreeIcon,
        // A blank title is named as one, since it is the case worth spotting.
        name:
          said === undefined
            ? tool
            : said.trim()
              ? said
              : `${tool}, blank ${field ?? "detail"}`,
      };
    }
    case "context": {
      return { icon: InfoIcon, name: joined("context", mark.detail) };
    }
    case "empty-step": {
      return { icon: DotsThreeIcon, name: "empty step" };
    }
    case "notes": {
      return { icon: PaperclipIcon, name: joined("data", mark.detail) };
    }
    case "pause": {
      return { icon: DotsThreeIcon, name: "pause" };
    }
    case "prose": {
      return { icon: ArticleIcon, name: latestWords(frame, "text") ?? "reply" };
    }
    case "reasoning": {
      return {
        icon: BrainIcon,
        name: latestWords(frame, "reasoning") ?? "reasoning",
      };
    }
    case "turn": {
      // A turn that ran out of steps or out of luck is the thing worth spotting
      // in a list where every other row went fine.
      const wentWrong = mark.phase === "capped" || mark.phase === "failed";
      return {
        icon: wentWrong ? WarningIcon : CheckIcon,
        name: joined("turn", mark.detail),
      };
    }
    case "user": {
      const words = latestWords(frame, "text");
      // A scripted message names what went with it; a recorded one its role.
      const sent = mark.detail === "user" ? undefined : mark.detail;
      return {
        icon: UserIcon,
        name: words
          ? `${words}${sent ? ` + ${sent}` : ""}`
          : joined("user", sent),
      };
    }
  }
}

/** A call's `field: value` detail as its field and what it said. */
function splitDetail(
  detail: string | undefined,
): [string | undefined, string | undefined] {
  if (detail === undefined) {
    return [undefined, undefined];
  }
  const at = detail.indexOf(": ");
  return at === -1
    ? [undefined, detail]
    : [detail.slice(0, at), detail.slice(at + 2)];
}

function joined(name: string, detail: string | undefined): string {
  return detail ? `${name}: ${detail}` : name;
}

/** The start of the newest text or thought in a frame's last message. */
function latestWords(
  frame: Frame,
  type: "reasoning" | "text",
): string | undefined {
  const parts = frame.messages.at(-1)?.parts ?? [];
  for (const part of parts.toReversed()) {
    if (part.type === type && "text" in part && part.text.trim()) {
      return part.text.trim().slice(0, 120);
    }
  }
  return undefined;
}

function noop() {
  // The transcript's callbacks all leave the page, which this has no use for:
  // nothing here is a real task.
}

/** A scenario's tasks, by session, each with its frames. */
type DebugTasks = Map<
  string,
  Omit<NonNullable<DebugScenario["tasks"]>[string], "script"> & {
    frames: Frame[];
  }
>;

/** Where each task the chat started begins: the frame, and when its call made it. */
type TaskStarts = Map<StoreId.Session, { at: number; startedAt: Date }>;

const FrameIndexContext = createContext(0);

/** A stand-in for a page's picture, changing as the frames go by. */
function DebugPagePicture() {
  const frameIndex = use(FrameIndexContext);
  const seed = Math.floor(frameIndex / 3);
  const widths = [60, 92, 74, 88, 66, 95, 70].map(
    (width, index) => 40 + ((width + seed * 13 + index * 7) % 60),
  );
  return (
    <div className="flex size-full flex-col gap-2 bg-background p-4">
      <div className="h-3 w-1/3 rounded-sm bg-foreground/20" />
      <div className="h-12 w-full rounded-md bg-foreground/5" />
      {widths.map((width, index) => (
        <div
          className="h-1.5 rounded-sm bg-foreground/10"
          key={index}
          style={{ width: `${width.toString()}%` }}
        />
      ))}
    </div>
  );
}

/**
 * Where a scripted task is at a frame: its whole run plays out between its
 * start and the end of its chat's frames.
 */
function taskFrame({
  frameIndex,
  lastFrameIndex,
  start,
  task,
}: {
  frameIndex: number;
  lastFrameIndex: number;
  start: number;
  task: { frames: Frame[] };
}) {
  const through =
    (frameIndex - start) / Math.max(lastFrameIndex - 3 - start, 1);
  const at = Math.min(
    Math.max(Math.round(through * (task.frames.length - 1)), 0),
    task.frames.length - 1,
  );
  return {
    messages: task.frames[at]?.messages ?? [],
    working: at < task.frames.length - 1,
  };
}

/**
 * The chat's tasks as the app's list has them at a frame, and each one's
 * messages. A task without a script ends where the wake saying it finished
 * lands, and works until then, as a real chat's does.
 */
function taskRecordsAt({
  chat,
  frameIndex,
  lastFrameIndex,
  parts,
  personFiles,
  taskStarts,
  tasks,
}: {
  chat: ChatId;
  frameIndex: number;
  lastFrameIndex: number;
  parts: readonly SessionMessagePart.Type[];
  personFiles: PersonFiles;
  taskStarts: TaskStarts;
  tasks: DebugTasks;
}): Pick<TranscriptRecords, "taskMessages" | "tasks"> {
  const records: ChildTask[] = [];
  const taskMessages = new Map<StoreId.Session, TranscriptMessage[]>();
  for (const [index, [id, { at, startedAt }]] of [
    ...taskStarts.entries(),
  ].entries()) {
    const known = {
      chatId: chat,
      handle: `t${(index + 1).toString()}`,
      id,
    };
    const task = tasks.get(id);
    if (task) {
      const { messages, working } = taskFrame({
        frameIndex,
        lastFrameIndex,
        start: at,
        task,
      });
      const step = latestStepIn(messages, task.title);
      const createdAt = messages[0]?.metadata.createdAt ?? startedAt;
      records.push({
        ...known,
        createdAt,
        slices: taskSlices(messages, personFiles),
        status: working
          ? { kind: "running", line: step ?? "Working" }
          : {
              kind:
                task.endedAs === "stopped" ? "done" : (task.endedAs ?? "done"),
              line: task.ended,
              summary: task.ended,
            },
        ...(step !== undefined && { step }),
        stoppable: working || task.endedAs === "waiting",
        ...(task.endedAs === "stopped" && { stoppedBy: "person" as const }),
        title: task.title,
        updatedAt: messages.at(-1)?.metadata.createdAt ?? createdAt,
        working,
      });
      taskMessages.set(id, lightMessages(messages));
      continue;
    }
    const finished = parts
      .flatMap((part) =>
        part.type === "data-taskEvent"
          ? part.data.events.map((event) => ({
              at: part.metadata.createdAt,
              event,
            }))
          : [],
      )
      .find(
        ({ event }) => event.sessionId === id && event.status !== "overdue",
      );
    if (finished) {
      const { event } = finished;
      const ended = event.summary?.split("```")[0];
      records.push({
        ...known,
        createdAt: startedAt,
        slices: [],
        status: {
          kind: event.status === "error" ? "failed" : "done",
          line: ended ?? event.title,
          ...(ended !== undefined && { summary: ended }),
        },
        stoppable: false,
        title: event.title,
        updatedAt: finished.at,
        working: false,
      });
      continue;
    }
    records.push({
      ...known,
      createdAt: startedAt,
      slices: [],
      status: { kind: "running", line: "Working" },
      stoppable: false,
      title: "Task",
      updatedAt: startedAt,
      working: true,
    });
  }
  return { taskMessages, tasks: records };
}

const debugSurface: TranscriptSurface = {
  onOpenFile: noop,
  onOpenTask: noop,
  onOpenUrl: noop,
  onStopCommand: noop,
  onStopTask: noop,
  PagePicture: DebugPagePicture,
};

function lightMessages(
  messages: Frame["messages"],
  /** The other computer they were sent on. */
  writtenOn?: string,
): TranscriptMessage[] {
  const changes = instructionsChanges(messages);
  return messages.flatMap((message) => {
    const light = transcriptMessage(message, {
      instructionsChanges: changes.get(message.id),
      ...(writtenOn !== undefined && {
        writtenOn: { device: writtenOn, here: false, name: writtenOn },
      }),
    });
    return light ? [light] : [];
  });
}

/** A real chat's last few turns, read once and only ever read. */
function ChatReplay({ id }: { id: ChatId }) {
  const { data: scenario, error } = useQuery({
    gcTime: 0,
    queryFn: async () => {
      const chat = await rpcClient.workspace.chats.byId.call({ id });
      const { sessionId } = chat ?? {};
      const stored = sessionId
        ? await rpcClient.workspace.message.list.call({ id, sessionId })
        : [];
      const frames = chatFrames(lastTurns(stored, 5));
      const name = chat?.title ?? id;
      return { chat: id, frames, id, name, script: [] };
    },
    queryKey: ["debug-transcript-replay", id],
    staleTime: Infinity,
  });
  return scenario ? (
    <QueryClientProvider client={readOnlyClient}>
      <Viewer scenario={scenario} />
    </QueryClientProvider>
  ) : (
    <>
      <ReplayPicker name={id} playing={{ chat: id }} />
      {error?.message ?? "Reading this chat…"}
    </>
  );
}

function RouteComponent() {
  const { chat, scenario: scenarioParam } = Route.useSearch();
  const scenario =
    scenarios.find((entry) => entry.id === scenarioParam) ?? scenarios[0];

  if (chat) {
    return <ChatReplay id={chat} key={chat} />;
  }
  if (!scenario) {
    return null;
  }

  return (
    <Viewer
      // Remounting per scenario is what resets the frame, the scroller, and
      // every group's open state together, so a scenario is always entered the
      // way it would be entered fresh.
      key={scenario.id}
      scenario={scenario}
    />
  );
}

/**
 * The scenario as a list, scrolled through rather than dragged.
 *
 * Scroll position *is* the frame: whichever row is under the band across the
 * middle is the one on screen, and the list can only come to rest on a frame.
 * What that buys over a drag handle is everything above and below the band,
 * which is the run either side of where the transcript has got to.
 */
function Timeline({
  frames,
  index,
  onInterrupt,
  onScrub,
}: {
  frames: Frame[];
  index: number;
  /** A reach for the list, which takes playback out of the driving seat. */
  onInterrupt: () => void;
  onScrub: (index: number) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);

  // Follows whatever moved the frame that was not the list itself: play, the
  // buttons, the arrow keys, a wheel. Skipped when the list is already there,
  // so dragging the scrollbar is never interrupted by being told where it is.
  useEffect(() => {
    const node = viewport.current;
    if (!node || Math.round(node.scrollTop / ROW_HEIGHT) === index) {
      return;
    }
    node.scrollTo({ top: index * ROW_HEIGHT });
  }, [index]);

  // The wheel is handled rather than scrolled with. A mouse sends one large
  // event per notch, which native scrolling turns into a jump of several
  // frames; capping every event at a single step makes a notch a step, and
  // leaves a trackpad's stream of small events as fast as it ever was.
  //
  // Native, and not React's `onWheel`, because React attaches wheel listeners
  // passively at the root and `preventDefault` there does nothing.
  const travel = useRef(0);
  const latest = useRef({ index, onInterrupt, onScrub });
  useEffect(() => {
    latest.current = { index, onInterrupt, onScrub };
  });
  useEffect(() => {
    const node = viewport.current;
    if (!node) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      latest.current.onInterrupt();
      travel.current += event.deltaY;
      if (Math.abs(travel.current) < WHEEL_STEP) {
        return;
      }
      const direction = travel.current > 0 ? 1 : -1;
      travel.current = 0;
      latest.current.onScrub(latest.current.index + direction);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", onWheel);
    };
  }, []);

  return (
    <div className="relative min-h-0 flex-1">
      {/* The band the current frame sits under. Painted before the list and
          never over it, so the row it marks stays the brightest thing in the
          panel; on the frame rather than in the scrolling content, so it holds
          still while the list moves. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-1/2 h-7 -translate-y-1/2 border-y border-border bg-accent"
      />
      <div
        className="relative h-full snap-y snap-mandatory scrollbar-thin scrollbar-color overflow-y-auto overscroll-contain"
        onPointerDown={onInterrupt}
        onScroll={(event) => {
          // Reporting only: playing scrolls the list too, so interrupting from
          // here would stop playback after a single step, and a scroll that
          // lands on the frame already shown is play following, not a seek.
          const at = Math.round(event.currentTarget.scrollTop / ROW_HEIGHT);
          if (at !== latest.current.index) {
            onScrub(at);
          }
        }}
        ref={viewport}
      >
        {/* Half the list's height less half a row, so the first and last frames
            can both reach the band. The percentage is of the scroll frame
            rather than of the content, which is what makes it work without
            measuring anything. */}
        <div className="h-[calc(50%-14px)]" />
        {frames.map((entry, at) => {
          const { icon: Icon, name } = describe(entry);
          const isCurrent = at === index;
          return (
            <button
              className={cn(
                "flex h-7 w-full snap-center items-center gap-2 px-3 text-left font-mono text-[11px]",
                isCurrent
                  ? "font-medium text-foreground"
                  : "text-muted-foreground/70 hover:text-foreground",
              )}
              key={at}
              onClick={() => {
                onScrub(at);
              }}
              // What the step carried, for a frame the transcript draws nothing
              // for. Enough to tell a blank activity from a real one.
              title={entry.mark.detail ?? name}
              type="button"
            >
              <Icon
                className={cn("size-3.5 shrink-0", !isCurrent && "opacity-60")}
                weight={isCurrent ? "fill" : undefined}
              />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {entry.mark.phase !== undefined && (
                <span
                  className={cn(
                    "shrink-0",
                    isCurrent ? "text-foreground/70" : "opacity-70",
                  )}
                >
                  {entry.mark.phase}
                </span>
              )}
            </button>
          );
        })}
        <div className="h-[calc(50%-14px)]" />
      </div>
    </div>
  );
}

function Toggle({
  checked,
  id,
  label,
  onChange,
}: {
  checked: boolean;
  id: string;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch checked={checked} id={id} onCheckedChange={onChange} />
      <Label className="cursor-pointer text-xs" htmlFor={id}>
        {label}
      </Label>
    </div>
  );
}

/** What a row's controls hand following back through, inside the scroller it needs. */
function ScrollRelease({ children }: { children: ReactNode }) {
  const { releaseAutoScroll } = useMessageScroller();
  return (
    <TranscriptScrollContext value={releaseAutoScroll}>
      {children}
    </TranscriptScrollContext>
  );
}

/** With `frames` it is a real chat's, drawn in place of a script. */
type Playable = DebugScenario & { chat?: ChatId; frames?: Frame[] };

function Viewer({ scenario }: { scenario: Playable }) {
  // The replay's own clock: pausing or scrubbing it leaves every chat in the
  // window's other tabs revealing at the window's pace.
  const [stage] = useState(() => new Stage());
  // Built once per scenario, and not because it is slow: every part keeps the
  // id it was born with, so React sees a row change rather than a row replaced,
  // which is the thing being looked at on this page.
  const [arrival, setArrival] = useAtom(arrivalAtom);
  const profile = PROFILES.find((entry) => entry.id === arrival);
  const frames = useMemo(
    () => scenario.frames ?? framesOf(scenario.script, profile?.chunkWords),
    [scenario.frames, scenario.script, profile?.chunkWords],
  );
  const [seed, setSeed] = useState(1);
  const recorded = useMemo(() => recordedTimes(frames), [frames]);
  // When each frame lands, for a timed run; none for one played a step at a time.
  const times = useMemo(
    () =>
      arrival === "recorded" && recorded
        ? recorded
        : profile
          ? frameTimes(frames, profile, seed)
          : undefined,
    [arrival, frames, profile, recorded, seed],
  );
  const [rate, setRate] = useAtom(rateAtom);
  const tasks = useMemo(
    () =>
      new Map(
        Object.entries(scenario.tasks ?? {}).map(([id, task]) => [
          id,
          { ...task, frames: framesOf(task.script) },
        ]),
      ),
    [scenario],
  );

  const lastIndex = Math.max(frames.length - 1, 0);
  const [replays, setReplays] = useAtom(replayAtom);
  const [index, setIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useAtom(speedAtom);
  const [isDeveloperMode, setIsDeveloperMode] = useAtom(developerModeAtom);
  const [autoScrolls, setAutoScrolls] = useAtom(autoScrollAtom);
  const [showsBottomEdge, setShowsBottomEdge] = useAtom(showsBottomEdgeAtom);
  const [shownMs, setShownMs] = useState<number>();
  const renderMs = useRef(0);
  /** Stage time into a timed run, which is what decides the frame on screen. */
  const elapsed = useRef(0);
  const [jumps, setJumps] = useState(0);
  /**
   * Seeks backward, each one drawing the transcript afresh: a turn kept
   * mounted would keep what it learned later in the run, such as the height
   * a working turn never shrinks below.
   */
  const [rewinds, setRewinds] = useState(0);
  const transcript = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // The last frame is the whole transcript, so not replaying is not a second way
  // of building one: it is the same fold, read at the end.
  const shown = replays ? Math.min(index, lastIndex) : lastIndex;
  const frame = frames[shown];
  const edge = useTranscriptEdge({ frameRef: transcript, index: shown });

  // A recorded chat's dates, moved so the frame on screen happened now: the
  // rows that time themselves against the wall clock (Thinking, a running
  // call, a task) then read what they read when it was recorded. Held while
  // play keeps pace with the recording, so a message no frame changed stays
  // the one object; a jump, or play at another pace, moves it again.
  const [clockShift, setClockShift] = useState(() =>
    frame?.at === undefined ? 0 : Date.now() - frame.at,
  );
  const recordedAt = frame?.at;
  useLayoutEffect(() => {
    if (recordedAt === undefined) {
      return;
    }
    const next = Date.now() - recordedAt;
    // oxlint-disable-next-line react/set-state-in-effect -- reads the clock as the frame changes, which rendering can't
    setClockShift((current) =>
      Math.abs(next - current) < 1000 ? current : next,
    );
  }, [recordedAt]);
  const onScreen = useMemo(
    () =>
      frame?.at === undefined
        ? frame
        : { ...frame, messages: messagesAsOfNow(frame.messages, clockShift) },
    [clockShift, frame],
  );

  const trace = useScrollTrace({
    active: replays,
    autoScroll: autoScrolls,
    frameIndex: shown,
    frameRef: transcript,
  });

  /**
   * Puts a frame on screen at once, as a scrub or a step does: the run's time
   * moves to when that frame landed, and every reply shows as far as its text
   * goes, since no reveal could have kept up with the jump.
   */
  const jumpTo = (next: number) => {
    const landed = Math.min(Math.max(next, 0), lastIndex);
    if (landed < shown) {
      setRewinds((count) => count + 1);
    }
    elapsed.current = times?.[landed] ?? 0;
    setIndex(landed);
    setJumps((count) => count + 1);
  };
  useLayoutEffect(() => {
    if (jumps > 0) {
      stage.catchUp();
    }
  }, [jumps, stage]);

  // A timed run plays on the stage's clock, so slowing or pausing it slows or
  // stops the reveals with it, and arrivals and reveals never drift apart.
  useEffect(() => {
    if (!replays || !times) {
      stage.setRate(1);
      return;
    }
    if (!isPlaying) {
      stage.setRate(0);
      return;
    }
    stage.setRate(rate);
    const last = times.at(-1) ?? 0;
    return stage.onTick((dtMs) => {
      elapsed.current += dtMs;
      setIndex(frameAt(times, elapsed.current));
      // A little past the last frame, so its reveal finishes before the clock stops.
      if (elapsed.current > last + 2000) {
        setIsPlaying(false);
      }
    });
  }, [isPlaying, rate, replays, stage, times]);
  useEffect(() => {
    if (!replays || !isPlaying || times) {
      return;
    }
    const timer = setInterval(() => {
      setIndex((current) => {
        if (current >= lastIndex) {
          setIsPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 1000 / speed);
    return () => {
      clearInterval(timer);
    };
  }, [isPlaying, lastIndex, replays, speed, times]);

  usePlaybackKeys({
    onStep: (by) => {
      if (!replays) {
        return;
      }
      setIsPlaying(false);
      jumpTo(shown + by);
    },
    onTogglePlay: () => {
      if (!replays) {
        return;
      }
      setIsPlaying((current) => !current);
    },
  });

  // What the transcript itself cost to render, taken from React rather than a
  // wall clock so it is the component's own work and not the page around it.
  // Read back a frame late, which is what keeps reporting it from being the
  // thing that triggers the next render.
  useEffect(() => {
    setShownMs(renderMs.current);
  }, [shown]);

  if (!frame || !onScreen) {
    return null;
  }

  return (
    <StageContext value={stage}>
      <ReplayPicker
        name={scenario.name}
        playing={
          scenario.chat ? { chat: scenario.chat } : { scenario: scenario.id }
        }
      />
      <div className="flex size-full min-h-0 [&_[data-inspected]]:rounded-sm [&_[data-inspected]]:outline [&_[data-inspected]]:outline-offset-2 [&_[data-inspected]]:outline-foreground/20">
        {/* The transcript's own scroll frame, matching the task view, so what is
          measured here is what ships: the same scroller, the same content
          column, the same padding. */}
        <div className="relative flex min-w-0 flex-1 flex-col" ref={transcript}>
          {replays && showsBottomEdge && edge && (
            <TranscriptEdgeOverlay edge={edge} />
          )}
          <MessageScrollerProvider autoScroll={autoScrolls}>
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport
                className="@container/transcript"
                data-transcript
              >
                <MessageScrollerContent
                  className="mx-auto w-full max-w-3xl p-4 pb-8 [--transcript-room:100cqi]"
                  ref={contentRef}
                >
                  <ScrollRelease>
                    <Profiler
                      id="transcript"
                      onRender={(_id, _phase, actualDuration) => {
                        renderMs.current = actualDuration;
                      }}
                    >
                      <FrameTranscript
                        chat={scenario.chat}
                        clockShift={clockShift}
                        key={rewinds}
                        commands={scenario.commands}
                        frame={onScreen}
                        frameIndex={shown}
                        frames={frames}
                        isDeveloperMode={isDeveloperMode}
                        pageTurns={scenario.pageTurns}
                        tasks={tasks}
                        videos={scenario.videos}
                        writtenOn={scenario.writtenOn}
                      />
                    </Profiler>
                  </ScrollRelease>
                </MessageScrollerContent>
              </MessageScrollerViewport>
            </MessageScroller>
          </MessageScrollerProvider>
        </div>

        <aside className="flex w-96 shrink-0 flex-col border-l bg-muted/20">
          {replays && (
            <div className="flex items-center gap-1 border-b px-2 py-1.5">
              <Button
                aria-label="Back to the start"
                onClick={() => {
                  setIsPlaying(false);
                  jumpTo(0);
                  trace.clear();
                }}
                size="icon-sm"
                variant="ghost"
              >
                <SkipBackIcon />
              </Button>
              <Button
                aria-label={isPlaying ? "Pause" : "Play"}
                onClick={() => {
                  // Playing from the end restarts, so the button never does
                  // nothing.
                  if (!isPlaying && index >= lastIndex) {
                    jumpTo(0);
                    trace.clear();
                  }
                  setIsPlaying(!isPlaying);
                }}
                size="icon-sm"
                variant="secondary"
              >
                {isPlaying ? <PauseIcon /> : <PlayIcon />}
              </Button>
              <Button
                aria-label="Skip to the end"
                onClick={() => {
                  setIsPlaying(false);
                  jumpTo(lastIndex);
                }}
                size="icon-sm"
                variant="ghost"
              >
                <SkipForwardIcon />
              </Button>

              {times && !isPlaying && (
                <Button
                  aria-label="One frame of time on"
                  className="font-mono"
                  onClick={() => {
                    stage.step(16);
                  }}
                  size="sm"
                  variant="ghost"
                >
                  +16ms
                </Button>
              )}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="ml-auto" size="sm" variant="ghost">
                    {arrival === "recorded" && recorded
                      ? "As recorded"
                      : (profile?.name ?? "Steps")}
                    <CaretDownIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      setArrival("steps");
                    }}
                  >
                    Steps
                  </DropdownMenuItem>
                  {recorded && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setIsPlaying(false);
                        setArrival("recorded");
                      }}
                    >
                      As recorded
                    </DropdownMenuItem>
                  )}
                  {PROFILES.map((option) => (
                    <DropdownMenuItem
                      key={option.id}
                      onSelect={() => {
                        setIsPlaying(false);
                        setArrival(option.id);
                      }}
                    >
                      {option.name}
                    </DropdownMenuItem>
                  ))}
                  {times && times !== recorded && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setSeed((current) => current + 1);
                      }}
                    >
                      New timing
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="font-mono" size="sm" variant="ghost">
                    {times
                      ? `${rate.toString()}×`
                      : `${speed.toString()} steps/s`}
                    <CaretDownIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {times
                    ? RATES.map((option) => (
                        <DropdownMenuItem
                          key={option}
                          onSelect={() => {
                            setRate(option);
                          }}
                        >
                          {option}×
                        </DropdownMenuItem>
                      ))
                    : SPEEDS.map((option) => (
                        <DropdownMenuItem
                          key={option}
                          onSelect={() => {
                            setSpeed(option);
                          }}
                        >
                          {option} steps/s
                        </DropdownMenuItem>
                      ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          {/* Switches and readouts on separate rows, because they grow for
            different reasons: a switch arrives when there is a new mode, a
            number every time something new is worth measuring. Sharing one row
            in a 288px sidebar means each new number competes with every switch
            already there, and the loser is silently clipped off the edge. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2">
            <Toggle
              checked={replays}
              id="transcript-replay"
              label="Replay"
              onChange={(next) => {
                setIsPlaying(false);
                setReplays(next);
              }}
            />
            <Toggle
              checked={isDeveloperMode}
              id="transcript-developer-mode"
              label="Dev mode"
              onChange={setIsDeveloperMode}
            />
            {/* Both of these are about watching frames land, and nothing lands
              when the transcript is simply there. */}
            {replays && (
              <>
                <Toggle
                  checked={autoScrolls}
                  id="transcript-auto-scroll"
                  label="Auto-scroll"
                  onChange={setAutoScrolls}
                />
                <Toggle
                  checked={showsBottomEdge}
                  id="transcript-bottom-edge"
                  label="Bottom edge"
                  onChange={setShowsBottomEdge}
                />
              </>
            )}
          </div>

          {/* Whether the agent is running is the last frame's business and nobody
            else's: it says the same thing for the whole scenario. What is worth
            watching is what each frame costs, and what it did to the column. */}
          <div className="flex items-center gap-3 border-b px-3 py-1.5 font-mono text-xs text-muted-foreground tabular-nums">
            <span>{shownMs === undefined ? "--" : shownMs.toFixed(1)}ms</span>
            {replays && times && (
              <span>{((times[shown] ?? 0) / 1000).toFixed(2)}s</span>
            )}
            {replays && (
              <span
                className={cn(trace.events.length > 0 && "text-destructive")}
                title="Moves the scroller made that nothing the reader did asked for"
              >
                {trace.events.length} moves
              </span>
            )}
            {edge && (
              <span
                className={cn(
                  "ml-auto",
                  edge.delta !== undefined &&
                    edge.delta < 0 &&
                    "text-destructive",
                )}
              >
                {edge.contentHeight}px
                {edge.delta === undefined
                  ? ""
                  : ` ${edge.delta >= 0 ? "+" : ""}${edge.delta.toString()}`}
              </span>
            )}
          </div>

          {replays && trace.events.length > 0 && (
            <ol className="max-h-28 shrink-0 overflow-y-auto border-b px-3 py-1.5 font-mono text-xs text-muted-foreground tabular-nums">
              {trace.events.map((event, at) => (
                <li key={trace.events.length - at}>
                  frame {event.frame}: {event.kind} {event.px}px in {event.mode}
                  {event.detail ? ` (${event.detail})` : ""}
                </li>
              ))}
            </ol>
          )}

          {replays && (
            <Timeline
              frames={frames}
              index={shown}
              onInterrupt={() => {
                setIsPlaying(false);
              }}
              onScrub={jumpTo}
            />
          )}
          <RowInspector
            // Only as tall as what it shows, so the timeline has the column.
            className={replays ? "max-h-2/5 shrink-0" : "flex-1"}
            frame={frame}
            messages={lightMessages(frame.messages)}
            sessionId={frame.messages[0]?.metadata.sessionId}
            transcript={transcript}
          />
        </aside>
      </div>
    </StageContext>
  );
}

/** Whether a video has been asked for as of these parts, and the chat not told of it. */
function isBeingMade(
  id: StoreId.Part,
  parts: readonly SessionMessagePart.Type[],
) {
  return (
    parts.some(
      (part) =>
        part.metadata.id === id &&
        part.type === "tool-generate_video" &&
        (part.state === "output-available" || part.state === "output-error"),
    ) &&
    !parts.some(
      (part) =>
        part.type === "data-videoEvent" &&
        part.data.videos.some((video) => video.id === id),
    )
  );
}

/**
 * A frame as the transcript draws it, through the same projection the feed uses,
 * and for a scenario that says so, a page of turns at a time as the feed gives them.
 */
function FrameTranscript({
  chat,
  clockShift,
  commands,
  frame,
  frameIndex,
  frames,
  isDeveloperMode,
  pageTurns,
  tasks,
  videos,
  writtenOn,
}: {
  chat: ChatId | undefined;
  /** How far the frame's dates were moved; see `clockShift` in `Viewer`. */
  clockShift: number;
  commands: DebugScenario["commands"];
  frame: Frame;
  frameIndex: number;
  frames: Frame[];
  isDeveloperMode: boolean;
  pageTurns: number | undefined;
  tasks: DebugTasks;
  videos: DebugScenario["videos"];
  writtenOn: DebugScenario["writtenOn"];
}) {
  const allMessages = useMemo(
    () => lightMessages(frame.messages, writtenOn),
    [frame.messages, writtenOn],
  );
  const personFiles = useMemo(() => {
    const reader = new PersonFilesReader(chat ?? DEBUG_CHAT);
    reader.read(frame.messages);
    return reader.current;
  }, [chat, frame.messages]);
  const [shownTurns, setShownTurns] = useState(pageTurns);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const turns = useMemo(
    () =>
      turnsOf(allMessages, { isRunning: frame.isAgentRunning }).map(
        (turn) => turn.id,
      ),
    [allMessages, frame.isAgentRunning],
  );
  const firstShown =
    shownTurns === undefined ? undefined : turns.at(-shownTurns);
  const from =
    firstShown === undefined
      ? 0
      : allMessages.findIndex((message) => message.id === firstShown);
  const messages = useMemo(
    () => allMessages.slice(Math.max(from, 0)),
    [allMessages, from],
  );
  const taskStarts = useMemo(() => {
    const starts: TaskStarts = new Map();
    for (const [at, each] of frames.entries()) {
      for (const message of each.messages) {
        for (const part of message.parts) {
          if (part.type === "tool-bash" && part.state === "output-available") {
            for (const handOff of part.output.handOffs ?? []) {
              if (!starts.has(handOff.sessionId)) {
                starts.set(handOff.sessionId, {
                  at,
                  startedAt: part.metadata.createdAt,
                });
              }
            }
          }
        }
      }
    }
    return starts;
  }, [frames]);
  const sessionId = frame.messages[0]?.metadata.sessionId;
  // Going for a while by now, or ended after its turn did.
  const [startedAgo] = useState(() => Date.now() - 40_000);
  const [noteRead, setNoteRead] = useState<{
    bodies: Record<string, DeveloperNoteBody>;
    notes: DeveloperNote[];
  }>({ bodies: {}, notes: [] });
  useEffect(() => {
    if (!isDeveloperMode || !sessionId) {
      return;
    }
    let isCurrent = true;
    void rpcClient.workspace.debug.developerNotes
      .call({ messages: [...frame.messages], sessionId })
      .then((read) => {
        if (isCurrent) {
          setNoteRead(read);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [frame.messages, isDeveloperMode, sessionId]);
  const records = useMemo((): TranscriptRecords => {
    const parts = frame.messages.flatMap((message) => message.parts);
    return {
      commands: sessionId
        ? (commands ?? []).map((command) => ({
            ...command,
            sessionId,
            startedAt: new Date(
              command.ranMs === undefined ? startedAgo : startedAgo + 40_000,
            ),
          }))
        : [],
      developerNotes: noteRead,
      hostPathOf: standInHostPath,
      parts,
      videos: (videos ?? [])
        .filter(({ id }) => isBeingMade(id, parts))
        .map((video) => ({ ...video, startedAt: new Date(startedAgo) })),
      ...taskRecordsAt({
        chat: chat ?? DEBUG_CHAT,
        frameIndex,
        lastFrameIndex: frames.length - 1,
        parts,
        personFiles,
        taskStarts: new Map(
          [...taskStarts].map(([id, start]) => [
            id,
            {
              ...start,
              startedAt: new Date(start.startedAt.getTime() + clockShift),
            },
          ]),
        ),
        tasks,
      }),
    };
  }, [
    chat,
    clockShift,
    commands,
    frame.messages,
    frameIndex,
    frames.length,
    noteRead,
    personFiles,
    sessionId,
    startedAgo,
    taskStarts,
    tasks,
    videos,
  ]);
  if (!sessionId) {
    return null;
  }
  return (
    <FrameIndexContext value={frameIndex}>
      <TranscriptSurfaceContext value={debugSurface}>
        <TranscriptRecordsContext value={records}>
          <Transcript
            chatEnd={{ isWaiting: false }}
            chatId={chat ?? DEBUG_CHAT}
            hasOlder={from > 0}
            isDeveloperMode={isDeveloperMode}
            isLoadingOlder={isLoadingOlder}
            isRunning={frame.isAgentRunning}
            messages={messages}
            onChooseModel={noop}
            onContinue={noop}
            onLoadOlder={() => {
              if (isLoadingOlder) {
                return;
              }
              setIsLoadingOlder(true);
              // A page takes a moment to arrive in the app, and the scroller has
              // to keep the reader's place when it does.
              window.setTimeout(() => {
                setShownTurns((count) => (count ?? 0) + (pageTurns ?? 0));
                setIsLoadingOlder(false);
              }, 250);
            }}
            onModelChange={noop}
            onRetry={noop}
            onRunAgain={noop}
            personFiles={personFiles}
            sessionId={sessionId}
          />
        </TranscriptRecordsContext>
      </TranscriptSurfaceContext>
    </FrameIndexContext>
  );
}
