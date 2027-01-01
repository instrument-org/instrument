import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { contactReport } from "@/client/lib/problem-reports";
import { openLogin } from "@/client/atoms/login-modal";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import { featurePause, type NoticeAction } from "@/client/lib/billing";
import {
  MicCapture,
  MicrophoneError,
  SampleCapture,
} from "@/client/lib/dictation-capture";
import {
  type HeardHere,
  type TakeHere,
  takeHere,
} from "@/client/lib/dictation-here";
import {
  microphoneName,
  resolveMicrophone,
} from "@/shared/dictation-microphone";
import {
  describeDictationProblem,
  type DictationBilling,
  type DictationProblem,
} from "@/client/lib/dictation-problems";
import { playDictationCue } from "@/client/lib/dictation-sounds";
import { toast } from "@/client/lib/toast";
import { currentOs, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type DictationMicrophone,
  type DictationStreamEvent,
  type DictationSurface,
  type DictationTrouble,
} from "@/shared/dictation";
import { APP_NAME } from "@instrument-org/shared";
import { safe } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** A recording stops itself here. */
const DICTATION_MAX_MS = 10 * 60 * 1000;
/** Anything shorter is a slip of the finger rather than something said. */
const MIN_RECORDING_MS = 1000;
/** How often a recording checks whether it has run to its limit. */
const TICK_MS = 1000;
/** How long the start tone waits for a microphone that sends only silence. */
const START_CUE_WAIT_MS = 800;
/**
 * How long Stop waits for the live stream's last words before uploading the
 * take instead. They usually come back in a tenth of a second.
 */
const LIVE_END_TIMEOUT_MS = 5000;

type StreamEnd = Extract<DictationStreamEvent, { type: "end" }>;

/** Long enough for an answer about the engine that is already known. */
const RUNS_KNOWN_MS = 100;
/** How long a press waits to hear whether the engine runs, before it offers the download anyway. */
const RUNS_WAIT_MS = 5000;

/** What `answer` settles to, or nothing when that takes longer than `ms`. */
function within<T>(ms: number, answer: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms, undefined);
    void answer.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/** A take's live stream: where its audio goes and what it has heard. */
type LiveStream = {
  abort: AbortController;
  /** Settles with the stream's `end`, or nothing once it is gone without one. */
  ended: Promise<StreamEnd | undefined>;
  finals: string[];
  id?: string;
  interim: string;
  /** Chunks recorded before the stream opened, sent once it does. */
  pending: Blob[];
  sending: Promise<unknown>;
  status: LiveText["status"];
};

/** What runs once a take's words land, which a press can set until they do. */
type Landing = { onLanded?: () => void };

/** The recording in progress, and what it reports to. */
type Session = {
  /** Its microphone, and what Stop does with what it heard. */
  capture?: MicCapture | SampleCapture;
  deliver: (text: string) => void;
  /** Stopped or canceled, so a start still opening the microphone lets it go. */
  ended: boolean;
  /** The take on this computer, in place of `live`. */
  here?: TakeHere;
  live?: LiveStream;
  /** Ends the hold that tells quitting a recording is in progress. */
  release?: () => void;
  /** Runs while the start tone waits for the microphone's first sound. */
  startCueTimer?: ReturnType<typeof setTimeout>;
  ticker?: ReturnType<typeof setInterval>;
};

/**
 * Tells the app a recording is in progress until the returned function is
 * called, so quitting asks first.
 */
function holdRecording() {
  const hold = new AbortController();
  void (async () => {
    const events = await rpcClient.dictation.recording.call(
      {},
      { signal: hold.signal },
    );
    for await (const _ of events) {
      // Nothing comes; the call is held open.
    }
  })().catch(() => undefined);
  return () => {
    hold.abort();
  };
}

/** Opens a take's live stream and hands on each of its events as it comes. */
async function listenLive(
  surface: DictationSurface,
  signal: AbortSignal,
  onEvent: (event: DictationStreamEvent) => void,
) {
  const events = await rpcClient.dictation.listen.call({ surface }, { signal });
  for await (const event of events) {
    onEvent(event);
  }
}

/**
 * The words a take's live stream has heard so far, for the box to show while
 * the person talks. `settled` is what will land; `interim` is the stretch
 * still being heard, which may change. `lost` and `unavailable` mean the
 * stream went away or never opened: the recording goes on, and its words
 * come from the whole take at Stop.
 */
type LiveText = {
  /** Read on this computer, where a slower one hears no words before Stop. */
  here?: true;
  interim: string;
  settled: string;
  status: "connecting" | "live" | "lost" | "unavailable";
};

export type DictationPhase =
  | { kind: "idle" }
  | { kind: "recording" }
  /** `asking` while the system's microphone prompt waits on an answer. */
  | { asking?: true; kind: "starting" }
  /**
   * `live` while the stream settles its last words, rather than the whole
   * take being transcribed; `here` while a take is read on this computer.
   * `sends` once Send was pressed for the take, so its words go as they land.
   */
  | { here?: true; kind: "transcribing"; live?: true; sends?: true };

export type Dictation = {
  /**
   * The microphone's popover that offers the account in place of this
   * computer, and what for.
   */
  accountOffer: { close: () => void; trouble: DictationTrouble | undefined };
  /** Throws the recording away, while {@link canCancelDictation} says so. */
  cancel: () => void;
  /** The microphone's popover about dictating on this computer. */
  download: {
    close: () => void;
    isOpen: boolean;
    /** Not now, which starts a recording and is not asked again. */
    notNow: () => void;
    /** Download was pressed. */
    onDownload: () => void;
  };
  /** What the live stream has heard, from the press until the words land. */
  live: LiveText | undefined;
  /** The microphone while it records, for the wave. */
  stream: MediaStream | undefined;
  phase: DictationPhase;
  start: () => void;
  /**
   * Ends the recording and sends it to be transcribed. `onLanded` runs once the
   * words have landed, which is how Enter while recording sends. With the
   * recording already ended, it runs once that one's words land. It is let go
   * where the recording fails to send.
   */
  stop: (options?: { onLanded?: () => void }) => void;
};

/**
 * What a send does while dictation is in play, for a box whose Send and
 * Enter must never leave dictated words behind: send now when idle, send once
 * the words land while recording or while they are on their way, and wait
 * while the mic opens.
 */
export function sendDuringDictation(
  phase: DictationPhase,
): "land-then-send" | "send" | "wait" {
  switch (phase.kind) {
    case "idle": {
      return "send";
    }
    case "recording":
    case "transcribing": {
      return "land-then-send";
    }
    case "starting": {
      return "wait";
    }
  }
}

/** Every take opening its microphone or recording, one per box at most. */
const takesUnderway = new Set<{ end: () => void }>();

/** Whether a dictation is in progress, from the press until its words land. */
export function isDictating(phase: DictationPhase): boolean {
  return phase.kind !== "idle";
}

/** Whether there is something Cancel would stop: a recording that has been sent is out of its hands. */
export function canCancelDictation(phase: DictationPhase): boolean {
  return (
    phase.kind === "starting" ||
    phase.kind === "recording" ||
    (phase.kind === "transcribing" && phase.here === true)
  );
}

/**
 * Opens the microphone picked in Settings, or the system default. The browser
 * lists microphones only together with speakers and cameras, which takes the
 * first press after the app opens a second or more on a busy computer, so the
 * list is read only when the one picked can't be opened by its id.
 */
async function openChosen<Capture>(
  chosen: DictationMicrophone | undefined,
  open: (deviceId?: string) => Promise<Capture>,
  isCanceled: () => boolean,
): Promise<{ capture: Capture; isMissing: boolean }> {
  try {
    return { capture: await open(chosen?.deviceId), isMissing: false };
  } catch (error) {
    if (
      !chosen ||
      !(error instanceof MicrophoneError) ||
      error.kind !== "no-microphone"
    ) {
      throw error;
    }
    const devices = await navigator.mediaDevices
      .enumerateDevices()
      .then((all) => all.filter((device) => device.kind === "audioinput"))
      .catch(() => []);
    if (isCanceled()) {
      throw error;
    }
    const { deviceId, missing } = resolveMicrophone(chosen, devices);
    return { capture: await open(deviceId), isMissing: missing };
  }
}

/**
 * Records from the microphone, sends the recording to be transcribed, and
 * hands the words to `onText`. Owns everything between the press and the
 * words landing: the microphone permission, the device picked in Settings,
 * the level meter, the clock, and every way that can fail, each said in a
 * toast. A recording that fails to send for a reason that might pass is kept
 * in memory for the toast's Try Again until the next recording starts.
 *
 * `onText` is the one from when the recording started, so words always land
 * where they were spoken into. With `finishOnUnmount`, a surface that goes
 * away mid-recording still gets its words, for one whose `onText` writes
 * somewhere that outlives it; otherwise the recording is thrown away.
 */
export function useDictation({
  finishOnUnmount = false,
  onText,
  surface,
}: {
  finishOnUnmount?: boolean;
  onText: (text: string) => void;
  surface: DictationSurface;
}): Dictation {
  const [phase, setPhase] = useState<DictationPhase>({ kind: "idle" });
  const [live, setLive] = useState<LiveText>();
  const [micStream, setMicStream] = useState<MediaStream>();
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [trouble, setTrouble] = useState<DictationTrouble>();
  // The press whose offer is open and not answered yet.
  const openOffer = useRef<Session>(undefined);
  // Each dictation's toasts are its own, so one box starting or landing never
  // takes away another's Try Again and strands its recording. Each toast gets
  // a fresh id: a toast shown under the id of one still up merges into it,
  // buttons included. An error toast's id is otherwise its title.
  const toastKey = `dictation:${surface}:${useId()}`;
  const toastCount = useRef(0);
  const nextToastId = () => `${toastKey}:${++toastCount.current}`;
  const shownToast = useRef<number | string>(undefined);
  const dismissToast = () => {
    if (shownToast.current !== undefined) {
      toast.dismiss(shownToast.current);
      shownToast.current = undefined;
    }
  };

  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const queryClient = useQueryClient();

  const isActiveTab = useIsActiveTab();

  // Read when a recording starts or ends, not when this rendered.
  const latest = useRef({ hasToken, isActiveTab, onText, preferences });
  useLayoutEffect(() => {
    latest.current = { hasToken, isActiveTab, onText, preferences };
  });

  // The recording in progress, if any, and what it reports to.
  const session = useRef<Session>(undefined);
  // A take that failed to send for a reason that might pass, for Try Again.
  const kept = useRef<{
    /** What to send again, or for a take on this computer, to read again. */
    audio: Blob | HeardHere;
    deliver: (text: string) => void;
  }>(undefined);
  // The take whose words are on their way, for a Send pressed meanwhile.
  const landingNow = useRef<Landing>(undefined);

  // The live stream whose words the box shows, until they land.
  const shownLive = useRef<LiveStream>(undefined);
  const publishLive = (stream: LiveStream) => {
    if (shownLive.current === stream) {
      setLive({
        interim: stream.interim,
        settled: stream.finals.join(" "),
        status: stream.status,
      });
    }
  };
  // The take on this computer whose words the box shows, the same way.
  const shownHere = useRef<TakeHere>(undefined);
  const clearLive = () => {
    shownHere.current = undefined;
    shownLive.current?.abort.abort();
    shownLive.current = undefined;
    setLive(undefined);
  };

  const feedLive = (stream: LiveStream, chunk: Blob) => {
    if (stream.status === "connecting") {
      stream.pending.push(chunk);
      return;
    }
    const { id } = stream;
    if (stream.status !== "live" || id === undefined) {
      return;
    }
    stream.sending = stream.sending.then(() =>
      safe(rpcClient.dictation.feed.call({ chunk, id })),
    );
  };

  /**
   * Sends Stop down the stream once the take's last audio has gone, and
   * waits for its `end`, or gives up on it after a moment.
   */
  const finishLive = async (stream: LiveStream) => {
    await stream.sending;
    if (stream.id !== undefined) {
      await safe(rpcClient.dictation.finish.call({ id: stream.id }));
    }
    return Promise.race([
      stream.ended,
      new Promise<undefined>((resolve) => {
        setTimeout(resolve, LIVE_END_TIMEOUT_MS);
      }),
    ]);
  };

  /**
   * The account as billing describes it now, read after a refusal so its
   * toast says what the chat's billing note would.
   */
  const readBilling = async (): Promise<DictationBilling> => {
    const refusedAt = new Date();
    const status = await queryClient
      .fetchQuery({
        ...rpcClient.billing.status.queryOptions(),
        staleTime: 0,
      })
      .catch(() => undefined);
    return { refusedAt, status, statusReadAt: Date.now() };
  };

  const actOnBilling = (action: NoticeAction) => {
    switch (action.kind) {
      case "choose-plan":
      case "start-trial":
      case "upgrade": {
        openPlans(action.plan, { isTrial: action.kind === "start-trial" });
        break;
      }
      case "contact": {
        openReportDialog(contactReport(action));
        break;
      }
      case "continue": {
        break;
      }
      case "sign-in": {
        openLogin({ instrumentOnly: true, reason: "dictation" });
        break;
      }
      case "update-card": {
        openAccount();
        break;
      }
      case "website": {
        if (action.page) {
          openWebsitePage(action.page, action.plan);
        }
        break;
      }
      default: {
        action.kind satisfies never;
      }
    }
  };

  const report = (
    problem: DictationProblem,
    retry?: () => void,
    billing?: DictationBilling,
  ) => {
    const notice = describeDictationProblem(problem, {
      billing,
      os: currentOs(),
    });
    const billingAction =
      typeof notice.action === "object" ? notice.action : undefined;
    const action = billingAction
      ? {
          label: billingAction.label,
          onClick: (event: { preventDefault: () => void }) => {
            // A toast holding the recording stays up for its Try again.
            if (notice.keepsRecording && retry) {
              event.preventDefault();
            }
            actOnBilling(billingAction);
          },
        }
      : notice.action === "retry" && retry
        ? { label: "Try again", onClick: retry }
        : notice.action === "sign-in" && retry
          ? {
              label: "Sign in",
              onClick: () => {
                openLogin({ instrumentOnly: true, reason: "dictation" }, retry);
              },
            }
          : notice.action === "open-settings"
            ? {
                label: isMacOS()
                  ? // oxlint-disable-next-line studio/no-os-words -- only on macOS
                    "Open System Settings"
                  : "Open settings",
                onClick: () => {
                  void rpcClient.dictation.access.openSettings
                    .call()
                    .catch((error: unknown) => {
                      toast.error("Couldn’t open settings", { cause: error });
                    });
                },
              }
            : notice.action === "reopen"
              ? {
                  label: "Reopen",
                  onClick: () => {
                    void rpcClient.dictation.access.reopen
                      .call()
                      .catch((error: unknown) => {
                        toast.error(`Couldn’t reopen ${APP_NAME}`, {
                          cause: error,
                        });
                      });
                  },
                }
              : undefined;
    const options = {
      action,
      // Billing's way forward leads; the held recording is sent from beside it.
      ...(billingAction &&
        notice.keepsRecording &&
        retry && { cancel: { label: "Try again", onClick: retry } }),
      description: notice.description,
      // A toast that holds a recording stays until it is answered, and so
      // does Reopen, the one place a chat says a restart is needed.
      ...((notice.keepsRecording || notice.action === "reopen") && {
        duration: Number.POSITIVE_INFINITY,
      }),
      id: nextToastId(),
    };
    dismissToast();
    shownToast.current =
      notice.tone === "info"
        ? toast.info(notice.title, options)
        : toast.error(notice.title, options);
  };

  const finish = (text: string, deliver: (text: string) => void) => {
    const words = text.trim();
    if (!words) {
      report({ kind: "nothing-heard" });
      return false;
    }
    deliver(words);
    return true;
  };

  // Only from rest: a retry while another take records or lands would set
  // the phase under it.
  const busy = useRef(false);

  const transcribe = async (
    audio: Blob,
    deliver: (text: string) => void,
    landing: Landing,
  ) => {
    const [error, result] = await safe(
      rpcClient.dictation.transcribe.call({ audio, surface }),
    );
    clearLive();
    landingNow.current = undefined;
    setPhase({ kind: "idle" });
    if (error) {
      kept.current = { audio, deliver };
      report({ kind: "server" }, retryKept);
      return;
    }
    if (result.ok) {
      kept.current = undefined;
      dismissToast();
      if (finish(result.text, deliver)) {
        landing.onLanded?.();
      }
      return;
    }
    const { failure } = result;
    if (failure.kind === "canceled") {
      return;
    }
    const problem: DictationProblem =
      failure.kind === "no-audio" ? { kind: "nothing-heard" } : failure;
    const notice = describeDictationProblem(problem, {
      os: currentOs(),
    });
    kept.current = notice.keepsRecording ? { audio, deliver } : undefined;
    if (problem.kind === "billing-refused") {
      const billing = await readBilling();
      report(problem, retryKept, billing);
      return;
    }
    report(problem, retryKept);
  };

  /** Whether billing's last status refuses dictation; one not read yet doesn't. */
  const isPaused = () =>
    featurePause(
      queryClient.getQueryData(
        rpcClient.billing.status.queryOptions().queryKey,
      ),
      "dictation",
      new Date(),
    ) !== undefined;

  /**
   * Offers the account once a take read here is over, when that is due. Only
   * the composer does: signing in takes the place of a dialog another box
   * sits in, and what was written there with it. A tab behind another doesn't,
   * since the popover would come up over the one in front.
   */
  const offerAccount = async () => {
    if (
      surface !== "composer" ||
      (latest.current.hasToken !== false && isPaused())
    ) {
      return;
    }
    const [, due] = await safe(rpcClient.dictation.here.accountOffer.call());
    if (
      due &&
      latest.current.isActiveTab &&
      !session.current &&
      !landingNow.current
    ) {
      setTrouble(due);
    }
  };

  /** The take on this computer whose words are waited for, from its Stop. */
  const reading = useRef<TakeHere>(undefined);

  /** The words of a take on this computer, in the box or in a toast's way of getting them. */
  const landHere = async (
    take: TakeHere,
    deliver: (text: string) => void,
    landing: Landing,
  ) => {
    reading.current = take;
    const text = await take.finish();
    if (reading.current !== take) {
      return;
    }
    reading.current = undefined;
    clearLive();
    landingNow.current = undefined;
    setPhase({ kind: "idle" });
    if (text === undefined) {
      kept.current = { audio: take.heard, deliver };
      report({ kind: "failed-here" }, retryKept);
      void offerAccount();
      return;
    }
    kept.current = undefined;
    dismissToast();
    if (finish(text, deliver)) {
      landing.onLanded?.();
      void offerAccount();
    }
  };

  const readAgainHere = (
    { language, samples }: HeardHere,
    deliver: (text: string) => void,
    landing: Landing,
  ) => {
    const take = takeHere(language, () => undefined);
    for (const heard of samples) {
      take.hear(heard);
    }
    return landHere(take, deliver, landing);
  };

  /**
   * Says why billing refused dictation, from its status for dictation: read
   * again after a take ended mid-stream, whose end names no refusal, or the
   * status already read when the mic was pressed.
   */
  const reportLimit = async (known?: DictationBilling) => {
    const billing = known ?? (await readBilling());
    const pause = featurePause(billing.status, "dictation", billing.refusedAt);
    const code = pause?.code;
    report(
      {
        kind: "billing-stopped",
        ...((code === "subscription-required" ||
          code === "usage-limit-exceeded") && {
          refusal: {
            code,
            ...(pause?.next && { next: pause.next }),
            outcome: pause?.outcome,
            reason: pause?.reason,
            resetsAt: pause?.resetsAt?.toISOString(),
          },
        }),
      },
      undefined,
      billing,
    );
  };

  function retryKept() {
    const take = kept.current;
    if (!take || session.current || busy.current) {
      return;
    }
    busy.current = true;
    // Its words wait for a new press of Send, whatever ended the take: the
    // person may have moved on since it failed.
    const { audio, deliver } = take;
    const landing: Landing = {};
    landingNow.current = landing;
    setPhase({
      kind: "transcribing",
      ...(!(audio instanceof Blob) && { here: true }),
    });
    void (
      audio instanceof Blob
        ? transcribe(audio, deliver, landing)
        : readAgainHere(audio, deliver, landing)
    ).finally(() => {
      busy.current = false;
    });
  }

  const endStartCueWait = (current: Session) => {
    clearTimeout(current.startCueTimer);
    current.startCueTimer = undefined;
  };

  const stopTimers = () => {
    if (session.current) {
      clearInterval(session.current.ticker);
      endStartCueWait(session.current);
    }
    setMicStream(undefined);
  };

  const playCue = (cue: "start" | "stop") => {
    if (latest.current.preferences?.dictationSounds !== false) {
      playDictationCue(cue);
    }
  };

  const stop = ({ onLanded }: { onLanded?: () => void } = {}) => {
    const current = session.current;
    if (!current && landingNow.current && onLanded) {
      landingNow.current.onLanded = onLanded;
      setPhase((now) =>
        now.kind === "transcribing" ? { ...now, sends: true } : now,
      );
      return;
    }
    const capture = current?.capture;
    if (!current || !capture || current.ended) {
      return;
    }
    current.ended = true;
    const landing: Landing = { onLanded };
    landingNow.current = landing;
    stopTimers();
    playCue("stop");
    session.current = undefined;
    const { here } = current;
    reading.current = here;
    const length = capture.elapsedMs();
    const stream = current.live;
    const streaming = stream?.status === "live";
    setPhase({
      kind: "transcribing",
      ...(here && { here: true }),
      // Words already in the box stay there until the final ones land.
      ...((streaming || here?.hasWords()) && {
        live: true,
      }),
      ...(onLanded && { sends: true }),
    });
    void capture
      .stop()
      .then(async (audio) => {
        if (here && reading.current !== here) {
          // Canceled while the last of it was recorded.
          return;
        }
        if (length < MIN_RECORDING_MS) {
          here?.cancel();
          reading.current = undefined;
          clearLive();
          landingNow.current = undefined;
          setPhase({ kind: "idle" });
          report({ kind: "too-short" });
          return;
        }
        if (here) {
          return landHere(here, current.deliver, landing);
        }
        const end = stream && streaming ? await finishLive(stream) : undefined;
        // A stream that heard the whole take can still end on words that
        // never settled, which only the whole recording has; at billing's
        // limit, which would refuse that upload too, they land as heard.
        const unsettled = stream?.interim ?? "";
        if (
          stream &&
          end?.complete &&
          (unsettled === "" || end.reason === "limit")
        ) {
          const text = [...stream.finals, unsettled].filter(Boolean).join(" ");
          clearLive();
          landingNow.current = undefined;
          setPhase({ kind: "idle" });
          kept.current = undefined;
          dismissToast();
          if (finish(text, current.deliver)) {
            landing.onLanded?.();
          }
          if (end.reason === "limit") {
            void reportLimit();
          }
          return;
        }
        // The stream missed some of the take, or never had it: the whole
        // recording is transcribed instead, as it would be without one.
        stream?.abort.abort();
        setPhase({
          kind: "transcribing",
          ...(landing.onLanded && { sends: true }),
        });
        // Only a take on this computer records no Blob.
        return audio && transcribe(audio, current.deliver, landing);
      })
      .finally(() => {
        // Quitting asks until the words have landed or the take has failed.
        current.release?.();
      });
  };

  const cancel = () => {
    if (reading.current) {
      reading.current.cancel();
      reading.current = undefined;
      landingNow.current = undefined;
      kept.current = undefined;
      clearLive();
      setPhase({ kind: "idle" });
      return;
    }
    const current = session.current;
    if (!current) {
      return;
    }
    current.ended = true;
    stopTimers();
    current.release?.();
    current.capture?.cancel();
    current.here?.cancel();
    session.current = undefined;
    clearLive();
    setPhase({ kind: "idle" });
  };

  // A take opening its microphone or recording, by how it ends, so a take
  // started in another box ends this one: its words still land.
  const endTake = useEffectEvent(() => {
    if (phase.kind === "starting") {
      cancel();
    } else {
      stop();
    }
  });
  useEffect(() => {
    if (phase.kind !== "recording" && phase.kind !== "starting") {
      return;
    }
    const take = {
      end: () => {
        endTake();
      },
    };
    takesUnderway.add(take);
    return () => {
      takesUnderway.delete(take);
    };
  }, [phase.kind]);

  /**
   * Opens the take's live stream and keeps what it hears. A stream that
   * can't open leaves the recording going, for an upload at Stop, unless
   * what refused it would refuse the upload too.
   */
  const openLive = (current: Session) => {
    let settle: (end: StreamEnd | undefined) => void = () => undefined;
    const stream: LiveStream = {
      abort: new AbortController(),
      ended: new Promise((resolve) => {
        settle = resolve;
      }),
      finals: [],
      interim: "",
      pending: [],
      sending: Promise.resolve(),
      status: "connecting",
    };
    current.live = stream;
    shownLive.current = stream;
    publishLive(stream);
    void (async () => {
      let end: StreamEnd | undefined;
      try {
        await listenLive(surface, stream.abort.signal, (event) => {
          switch (event.type) {
            case "open": {
              stream.id = event.id;
              stream.status = "live";
              for (const chunk of stream.pending.splice(0)) {
                feedLive(stream, chunk);
              }
              break;
            }
            case "unavailable": {
              stream.status = "unavailable";
              const { failure } = event;
              if (session.current === current) {
                if (failure.kind === "signed-out") {
                  cancel();
                  report(failure);
                } else if (failure.kind === "billing-refused") {
                  cancel();
                  const { refusal } = failure;
                  void readBilling().then((billing) => {
                    report(
                      { kind: "billing-stopped", refusal },
                      undefined,
                      billing,
                    );
                  });
                }
              }
              break;
            }
            case "text": {
              if (event.final) {
                if (event.text) {
                  stream.finals.push(event.text);
                }
                stream.interim = "";
              } else {
                stream.interim = event.text;
              }
              break;
            }
            case "end": {
              end = event;
              // Billing ended the take: what was heard lands.
              if (event.reason === "limit" && session.current === current) {
                stop();
              }
              break;
            }
            case "lost": {
              stream.status = "lost";
              break;
            }
          }
          publishLive(stream);
        });
      } catch {
        // Closed by us, or the app's own link went away mid-take.
        if (stream.status === "connecting") {
          stream.status = "unavailable";
        } else if (stream.status === "live" && !end) {
          stream.status = "lost";
        }
        publishLive(stream);
      }
      settle(end);
    })();
  };

  const start = async ({ offers = true }: { offers?: boolean } = {}) => {
    if (phase.kind !== "idle" || session.current) {
      return;
    }
    for (const take of takesUnderway) {
      take.end();
    }
    const {
      hasToken: signedIn,
      onText: deliver,
      preferences: prefs,
    } = latest.current;
    const current: Session = {
      deliver,
      ended: false,
    };
    session.current = current;
    setTrouble(undefined);
    const leave = () => {
      session.current = undefined;
      setPhase({ kind: "idle" });
    };
    const [, press] = await safe(rpcClient.dictation.press.call());
    if (current.ended) {
      return;
    }
    if (!press) {
      leave();
      report({ kind: "capture-failed" });
      return;
    }
    // Billing's refusal is no reason to stop someone this computer can serve.
    const isHere =
      press.place === "here" || (press.canReadHere === true && isPaused());
    // Signed out, the download is the way to dictate, so a press always comes
    // to it. Signed in, only when it is due, and never on the way from Not now.
    const isOffered =
      press.offer !== undefined &&
      (signedIn === false || (offers && press.offer.isDue));
    if (isOffered) {
      const runs = safe(rpcClient.dictation.here.runs.call()).then(
        ([, answer]) => answer !== false,
      );
      let answer = await within(RUNS_KNOWN_MS, runs);
      // A Mac has what the engine needs, so the offer doesn't wait there.
      // Elsewhere the engine can be missing a library of the system's.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a cancel while the engine was tried
      if (answer === undefined && !current.ended && !isMacOS()) {
        setPhase({ kind: "starting" });
        answer = await within(RUNS_WAIT_MS, runs);
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a cancel while the engine was tried
      if (current.ended) {
        return;
      }
      if (answer !== false) {
        leave();
        openOffer.current = current;
        setIsDownloadOpen(true);
        // An offer made before the answer is taken back when that is no.
        void runs.then((works) => {
          if (works) {
            return;
          }
          setIsDownloadOpen(false);
          // Unanswered, the press goes on to signing in. Signed in, the next
          // press records: a microphone never opens by itself.
          if (openOffer.current === current && signedIn === false) {
            void start();
          }
        });
        return;
      }
    }
    if (!isHere && signedIn === false) {
      leave();
      // The sign-in dialog would take the place of a dialog this box sits
      // in, and what was written there with it, so only the composer opens it.
      if (surface === "composer") {
        openLogin({ instrumentOnly: true, reason: "dictation" });
      } else {
        dismissToast();
        shownToast.current = toast.info("Sign in to dictate", {
          description: `Dictation comes with an ${APP_NAME} account.`,
          id: nextToastId(),
        });
      }
      return;
    }
    // Billing already said dictation is paused, so the microphone stays
    // closed. A status not read yet lets the take start, as `useCanDictate`.
    const { queryKey: statusKey } = rpcClient.billing.status.queryOptions();
    const status = queryClient.getQueryData(statusKey);
    const readAt = new Date(
      queryClient.getQueryState(statusKey)?.dataUpdatedAt ?? 0,
    );
    if (!isHere && featurePause(status, "dictation", new Date())) {
      leave();
      void reportLimit({
        refusedAt: readAt,
        status,
        statusReadAt: readAt.getTime(),
      });
      return;
    }

    const giveUp = (problem?: DictationProblem) => {
      if (session.current === current) {
        session.current = undefined;
        current.here?.cancel();
        clearLive();
        setPhase({ kind: "idle" });
      }
      if (problem && !current.ended) {
        report(problem);
      }
    };

    // A refusal is known before anything starts, so it goes straight to the
    // toast. macOS asks once, and until then getUserMedia would fail without
    // asking, so the box says it waits on that answer meanwhile.
    const [, access] = await safe(rpcClient.dictation.access.status.call());
    let answer = access;
    if (answer === "not-determined") {
      setPhase({ asking: true, kind: "starting" });
      answer = (await safe(rpcClient.dictation.access.request.call()))[1];
    }
    if (answer === "reopen") {
      giveUp({ kind: "microphone-reopen" });
      return;
    }
    if (answer === "denied" || answer === "restricted") {
      giveUp({ kind: "microphone-refused" });
      return;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a cancel while main answered
    if (current.ended) {
      // Canceled while macOS was asked: the microphone stays closed.
      giveUp();
      return;
    }
    setPhase({ kind: "starting" });

    kept.current = undefined;
    dismissToast();
    // The stream opens while the microphone does, or the engine on this
    // computer starts, and hears the take from its first sample once ready.
    if (isHere) {
      const take = takeHere(press.language, (words) => {
        if (shownHere.current === take) {
          setLive({ ...words, here: true, status: "live" });
        }
      });
      current.here = take;
      shownHere.current = take;
      setLive({ here: true, interim: "", settled: "", status: "live" });
    } else {
      openLive(current);
    }

    const { here } = current;
    const playStartCue = () => {
      endStartCueWait(current);
      playCue("start");
    };
    // The browser hands on zeros until the microphone sends its first audio,
    // which can take half a second, and what is said meanwhile is lost.
    let isMicrophoneHeard = false;
    const hear = (samples: Float32Array<ArrayBuffer>) => {
      here?.hear(samples);
      isMicrophoneHeard =
        isMicrophoneHeard || samples.some((sample) => sample !== 0);
      if (isMicrophoneHeard && current.startCueTimer !== undefined) {
        playStartCue();
      }
    };
    // Picked out here: the React Compiler takes no condition inside a `try`.
    const open: (deviceId?: string) => Promise<MicCapture | SampleCapture> =
      here
        ? (deviceId) => SampleCapture.open(deviceId, hear)
        : (deviceId) => MicCapture.open(deviceId);
    const chosen = prefs?.dictationMicrophone;
    let opened: { capture: MicCapture | SampleCapture; isMissing: boolean };
    try {
      opened = await openChosen(chosen, open, () => current.ended);
    } catch (error) {
      giveUp(
        error instanceof MicrophoneError
          ? { kind: error.kind }
          : { kind: "capture-failed" },
      );
      return;
    }
    const { capture } = opened;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a cancel while the microphone opened
    if (current.ended) {
      // Canceled, or the surface went away, while the microphone opened.
      capture.cancel();
      return;
    }
    if (opened.isMissing && chosen) {
      toast.info("Using the system default microphone", {
        description: `“${microphoneName(chosen.label)}” isn’t connected right now.`,
        id: "dictation:microphone-missing",
      });
    }

    current.capture = capture;
    current.release = holdRecording();
    if ("onChunk" in capture) {
      capture.onChunk((chunk) => {
        if (current.live) {
          feedLive(current.live, chunk);
        }
      });
    }
    current.ticker = setInterval(() => {
      if (capture.elapsedMs() >= DICTATION_MAX_MS) {
        stop();
      }
    }, TICK_MS);
    // A microphone that goes away mid-take keeps what it heard.
    capture.onEnded(() => {
      stop();
    });
    setMicStream(capture.stream);
    setPhase({ kind: "recording" });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by samples that came while the microphone opened
    if (here && !isMicrophoneHeard) {
      current.startCueTimer = setTimeout(playStartCue, START_CUE_WAIT_MS);
    } else {
      playStartCue();
    }
  };

  // Gone mid-recording: finish it when its words have somewhere to go,
  // otherwise let the microphone go.
  const onUnmount = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    onUnmount.current = () => {
      openOffer.current = undefined;
      if (!session.current) {
        return;
      }
      if (finishOnUnmount && session.current.capture) {
        stop();
      } else {
        cancel();
      }
    };
  });
  useEffect(
    () => () => {
      onUnmount.current();
    },
    [],
  );

  return {
    accountOffer: {
      close: () => {
        setTrouble(undefined);
      },
      trouble,
    },
    cancel,
    download: {
      close: () => {
        openOffer.current = undefined;
        setIsDownloadOpen(false);
      },
      isOpen: isDownloadOpen,
      notNow: () => {
        openOffer.current = undefined;
        void safe(rpcClient.dictation.here.declineOffer.call());
        setIsDownloadOpen(false);
        void start({ offers: false });
      },
      onDownload: () => {
        openOffer.current = undefined;
      },
    },
    live,
    phase,
    start: () => {
      void start();
    },
    stop,
    stream: micStream,
  };
}
