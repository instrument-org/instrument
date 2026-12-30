import { displayLocale } from "@/client/lib/display-locale";
import { SettingsContextMenu } from "@/client/components/settings-context-menu";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import {
  DictationPopover,
  useDictationModels,
  useOfferedDownload,
} from "@/client/components/dictation-download";
import { Button } from "@/client/components/ui/button";
import { Delayed } from "@/client/components/ui/delayed";
import { Spinner } from "@/client/components/ui/spinner";
import { Textarea } from "@/client/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import {
  type Dictation,
  canCancelDictation,
  isDictating,
  useDictation,
} from "@/client/hooks/use-dictation";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { featurePause } from "@/client/lib/billing";
import {
  appendDictatedText,
  appendDictatedTextWithin,
} from "@/client/lib/dictation-text";
import { createWaveLevel, rmsOf } from "@/client/lib/dictation-wave-level";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { dictationPlace, type DictationSurface } from "@/shared/dictation";
import { useQuery } from "@tanstack/react-query";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MicrophoneIcon } from "@phosphor-icons/react/Microphone";
import { XIcon } from "@phosphor-icons/react/X";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The microphone, then Done in the same place while recording, so the click
 * that starts a take can end it. Its check mark says the words are kept, where
 * the square that stops a chat would read as throwing them away. It never
 * stands in for Send: where there is a Send, it sits to its left, and gives
 * the spinner to it once Send was pressed for the take.
 */
function DictationButton({
  accelerator,
  className,
  dictation,
  disabled = false,
  size = "md",
}: {
  /** The chord that starts and stops it, shown in its tooltip where one does. */
  accelerator?: ShortcutAccelerator;
  className?: string;
  dictation: Dictation;
  disabled?: boolean;
  /** `sm` for a pill or a field, `md` beside a block composer's Send. */
  size?: "md" | "sm";
}) {
  const { phase } = dictation;
  const box = size === "sm" ? "size-7" : "size-8";
  const icon = size === "sm" ? "size-4" : "size-[18px]";

  if (phase.kind === "recording" || phase.kind === "transcribing") {
    const working = phase.kind === "transcribing";
    const sending = working && phase.sends === true;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-hidden={sending}
            aria-label={working ? "Transcribing" : "Done"}
            className={cn(
              box,
              // Comes in from the microphone's dimmed ink, which it replaces.
              "animate-in duration-200 fade-in-50 motion-reduce:animate-none",
              "shrink-0 rounded-full bg-foreground/9 p-0 text-foreground not-disabled:hover:bg-foreground/14 not-disabled:active:bg-foreground/18 disabled:opacity-100 dark:bg-foreground/12 dark:not-disabled:hover:bg-foreground/18 dark:not-disabled:active:bg-foreground/22",
              sending && "invisible",
              className,
            )}
            disabled={working}
            onClick={() => {
              dictation.stop();
            }}
            variant="ghost-muted"
          >
            {working ? (
              <Spinner className={icon} delay={0} />
            ) : (
              <CheckIcon
                className={cn(
                  icon,
                  "animate-in duration-200 zoom-in-60 motion-reduce:animate-none",
                )}
              />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-2">
          Done
          {accelerator && <ShortcutKeys accelerator={accelerator} />}
        </TooltipContent>
      </Tooltip>
    );
  }

  const isOpen =
    dictation.download.isOpen || dictation.accountOffer.trouble !== undefined;
  return (
    <DictationPopover dictation={dictation}>
      <span className="relative flex shrink-0">
        <DownloadRing />
        <Tooltip>
          <TooltipTrigger asChild>
            <SettingsContextMenu
              label="Dictation Settings"
              request={{ setting: "dictation-microphone" }}
            >
              <Button
                aria-label={
                  phase.kind === "starting"
                    ? "Starting the microphone"
                    : "Dictate"
                }
                className={cn(
                  box,
                  "shrink-0 rounded-full p-0",
                  isOpen && "bg-foreground/6 text-foreground",
                  className,
                )}
                disabled={disabled || phase.kind === "starting"}
                onClick={dictation.start}
                variant="ghost-muted"
              >
                {phase.kind === "starting" ? (
                  // A microphone mostly opens before a spinner says anything.
                  <Delayed
                    ms={250}
                    placeholder={<MicrophoneIcon className={icon} />}
                  >
                    <Spinner className={icon} delay={0} />
                  </Delayed>
                ) : (
                  <MicrophoneIcon className={icon} />
                )}
              </Button>
            </SettingsContextMenu>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            Dictate
            {accelerator && <ShortcutKeys accelerator={accelerator} />}
          </TooltipContent>
        </Tooltip>
      </span>
    </DictationPopover>
  );
}

/** How far along the download is, drawn around the microphone while it runs. */
function DownloadRing() {
  const offered = useOfferedDownload();
  if (offered?.status.kind !== "downloading") {
    return null;
  }
  const done = offered.status.receivedMb / offered.mb;
  const radius = 14;
  const length = 2 * Math.PI * radius;
  const circle = { cx: 16, cy: 16, fill: "none", r: radius, strokeWidth: 2 };
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full -rotate-90"
      viewBox="0 0 32 32"
    >
      <circle {...circle} className="stroke-foreground/15" />
      <circle
        {...circle}
        className="stroke-brand-500 transition-[stroke-dashoffset] duration-200"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - done)}
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Throws the recording away, as a round ✕ ahead of the wave, away from Done.
 * Only while there is something to stop: once a recording has been sent there
 * is nothing here to discard, so it goes invisible but keeps its place, and nothing
 * beside it moves as the words land.
 */
function DictationCancel({
  className,
  dictation,
  escapeCancels = false,
  size = "md",
}: {
  className?: string;
  dictation: Dictation;
  /** Escape cancels too, which its tooltip then shows. */
  escapeCancels?: boolean;
  size?: "md" | "sm";
}) {
  const { phase } = dictation;
  if (!isDictating(phase)) {
    return null;
  }
  const spent = !canCancelDictation(phase);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-hidden={spent}
          aria-label="Cancel"
          className={cn(
            size === "sm" ? "size-7" : "size-8",
            "shrink-0 rounded-full p-0 ring-1 ring-border",
            spent && "invisible",
            className,
          )}
          disabled={spent}
          onClick={dictation.cancel}
          variant="ghost-muted"
        >
          <XIcon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        Cancel
        {escapeCancels && <ShortcutKeys accelerator="Escape" />}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Cancel, the wave and the microphone or Done, in a row: Cancel and the wave
 * only while dictating, the microphone alone otherwise. The microphone and
 * Done share the last place, so the row grows to the left as a take starts.
 */
export function DictationControls({
  accelerator,
  className,
  dictation,
  disabled,
  escapeCancels,
  size = "md",
  waveClassName,
}: {
  accelerator?: ShortcutAccelerator;
  className?: string;
  dictation: Dictation;
  disabled?: boolean;
  escapeCancels?: boolean;
  size?: "md" | "sm";
  /** The wave's size, where the row has less room than a composer's. */
  waveClassName?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <DictationCancel
        dictation={dictation}
        escapeCancels={escapeCancels}
        size={size}
      />
      <DictationWave
        className={cn("mx-1", waveClassName)}
        dictation={dictation}
      />
      <DictationButton
        accelerator={accelerator}
        dictation={dictation}
        disabled={disabled}
        size={size}
      />
    </div>
  );
}

/** How often the wave takes a new bar from the microphone. */
const WAVE_STEP_MS = 50;
const WAVE_BAR_PX = 2;
const WAVE_GAP_PX = 2;

/**
 * A small wave of the microphone's recent loudness, newest at the right, so
 * someone can see it hears them before any words come. Its height follows
 * the voice rather than the room (`createWaveLevel`), and it keeps its place
 * flat once the recording stops.
 */
function DictationWave({
  className,
  dictation,
}: {
  className?: string;
  dictation: Dictation;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { phase, stream } = dictation;
  const live = phase.kind === "recording" ? stream : undefined;
  const shown = isDictating(phase);
  useEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const width = element.clientWidth;
    const height = element.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    element.width = Math.round(width * ratio);
    element.height = Math.round(height * ratio);
    const painter = element.getContext("2d");
    const bars: number[] = Array.from(
      { length: Math.floor(width / (WAVE_BAR_PX + WAVE_GAP_PX)) },
      () => 0,
    );
    const paint = () => {
      if (!painter) {
        return;
      }
      painter.setTransform(ratio, 0, 0, ratio, 0, 0);
      painter.clearRect(0, 0, width, height);
      painter.fillStyle = getComputedStyle(element).color;
      bars.forEach((level, index) => {
        const bar = Math.max(WAVE_BAR_PX, level * height);
        painter.beginPath();
        painter.roundRect(
          index * (WAVE_BAR_PX + WAVE_GAP_PX),
          (height - bar) / 2,
          WAVE_BAR_PX,
          bar,
          WAVE_BAR_PX / 2,
        );
        painter.fill();
      });
    };
    paint();
    if (!live) {
      return;
    }
    const context = new AudioContext();
    const analyzer = context.createAnalyser();
    analyzer.fftSize = 1024;
    context.createMediaStreamSource(live).connect(analyzer);
    const samples = new Float32Array(analyzer.fftSize);
    const level = createWaveLevel();
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (time - last < WAVE_STEP_MS) {
        return;
      }
      last = time;
      analyzer.getFloatTimeDomainData(samples);
      bars.shift();
      bars.push(level(rmsOf(samples)));
      paint();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      void context.close().catch(() => undefined);
    };
  }, [live, shown]);
  if (!shown) {
    return null;
  }
  return (
    <canvas
      aria-hidden="true"
      className={cn("h-5 w-24 shrink-0 text-muted-foreground/70", className)}
      ref={canvas}
    />
  );
}

/**
 * What stands in for the words when there are none to show: that it waits
 * on the system's microphone prompt, that it is listening, or that they are
 * on their way. A live stream that is gone loses no words, since the whole
 * take is transcribed once it ends, so it changes nothing the person sees.
 */
function quietLine({ phase }: Dictation) {
  if (phase.kind === "starting" && phase.asking) {
    return "Waiting for microphone access…";
  }
  return phase.kind === "transcribing" && !phase.live
    ? "Transcribing…"
    : "Listening…";
}

/**
 * The words to show where they will land, for a box that shows them in its
 * text: what has been heard, or on this computer, where that can be nothing
 * until Stop, that it is listening. Once the live stream is gone, the words it
 * settled stay and the stretch it was still hearing goes, since it would
 * never change again.
 */
export function landingWords(dictation: Dictation): {
  interim: string;
  settled: string;
} {
  const { live } = dictation;
  const quiet = quietLine(dictation);
  const settled = live?.settled ?? "";
  const gone = live?.status === "lost" || live?.status === "unavailable";
  if (live?.here && quiet === "Listening…" && !settled && !live.interim) {
    return { interim: quiet, settled };
  }
  return quiet === "Listening…"
    ? { interim: gone ? "" : (live?.interim ?? ""), settled }
    : { interim: quiet, settled: live?.status === "lost" ? settled : "" };
}

/**
 * The words being heard, on one line: settled words in full, the stretch
 * still being heard fainter after them. Once the line is full it keeps the
 * newest words in view and fades the start out, so it never grows and nothing
 * around it moves. Before any words it says it is listening.
 */
export function DictationReadout({
  className,
  dictation,
}: {
  className?: string;
  dictation: Dictation;
}) {
  const { phase } = dictation;
  const line = useRef<HTMLSpanElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const shown = landingWords(dictation);
  // The words against the line rather than the line's own scroll width,
  // which stops counting them once they overflow at the start.
  useLayoutEffect(() => {
    setOverflowing(
      line.current !== null &&
        words.current !== null &&
        words.current.offsetWidth > line.current.clientWidth,
    );
  }, [shown.settled, shown.interim]);
  if (!isDictating(phase)) {
    return null;
  }
  const quiet = quietLine(dictation);
  return (
    <span
      aria-live="polite"
      className={cn(
        "flex min-w-0 flex-1 overflow-hidden text-sm whitespace-nowrap",
        overflowing &&
          "justify-end [mask-image:linear-gradient(to_right,transparent,black_2rem)]",
        className,
      )}
      ref={line}
      role="status"
    >
      {shown.settled || (shown.interim && quiet === "Listening…") ? (
        <span className="shrink-0" ref={words}>
          {shown.settled}
          {shown.settled && shown.interim ? " " : ""}
          <span className="text-muted-foreground">{shown.interim}</span>
        </span>
      ) : (
        <span className="truncate text-muted-foreground">{quiet}</span>
      )}
    </span>
  );
}

/**
 * Dictation for a plain text field: the words go at the end of `value`, on a
 * line of their own, and nothing typed meanwhile is lost. With `maxLength`,
 * words that don't fit are cut at the limit and a toast says so. The form
 * reads `isDictating(phase)` to hold its submit until the words land.
 */
export function useDictatedText({
  maxLength,
  onChange,
  surface,
  value,
}: {
  maxLength?: number;
  onChange: (value: string) => void;
  surface: DictationSurface;
  value: string;
}): Dictation {
  // The words land after any typing done while they were transcribed.
  const latest = useRef({ onChange, value });
  useLayoutEffect(() => {
    latest.current = { onChange, value };
  });
  return useDictation({
    onText: (text) => {
      const { onChange: change, value: current } = latest.current;
      if (maxLength === undefined) {
        change(appendDictatedText(current, text));
        return;
      }
      const fitted = appendDictatedTextWithin(current, text, maxLength);
      change(fitted.text);
      if (fitted.trimmed) {
        toast.info("Dictation was too long", {
          description: `The limit is ${maxLength.toLocaleString(displayLocale)} characters, so the rest was left out.`,
        });
      }
    },
    surface,
  });
}

/**
 * Whether dictation works now: on this computer, or by an account that is
 * signed in and that billing doesn't refuse. Before billing's status is read,
 * it can, as `featurePause` leaves it.
 */
export function useCanDictate() {
  const { data: status, isSignedOut } = useBillingStatus();
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const place = dictationPlace({
    language: preferences?.dictationLanguage,
    models: useDictationModels(),
  });
  return (
    place === "here" ||
    (!isSignedOut && !featurePause(status, "dictation", new Date()))
  );
}

/**
 * A textarea with dictation along its foot, inside the box: the microphone at
 * the right, and while recording, the words being heard along the foot with
 * Cancel, the wave and Done together at its right. What is already in the box stays, editable, and gets the new
 * words after it. With no way to dictate, it is a plain textarea: the way to
 * sign in or a plan is the composer's microphone, not this box's.
 */
export function DictatedTextarea({
  className,
  dictation,
  ...props
}: React.ComponentProps<typeof Textarea> & { dictation: Dictation }) {
  const canDictate = useCanDictate();
  if (!canDictate && !isDictating(dictation.phase)) {
    return <Textarea className={className} {...props} />;
  }
  return (
    <div className="relative">
      <Textarea className={cn("pb-10", className)} {...props} />
      <div className="pointer-events-none absolute inset-x-2 bottom-1.5 flex items-center gap-2 [&>*]:pointer-events-auto">
        <DictationReadout dictation={dictation} />
        <DictationControls
          className="ml-auto"
          dictation={dictation}
          disabled={props.disabled}
          size="sm"
        />
      </div>
    </div>
  );
}
