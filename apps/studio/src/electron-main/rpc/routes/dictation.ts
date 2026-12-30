import { transcribeDictation } from "@/electron-main/platform-api/dictation";
import {
  feedDictation,
  finishDictation,
  listenForDictation,
} from "@/electron-main/platform-api/dictation-stream";
import {
  dueAccountOffer,
  noteAccountOfferShown,
  setDictationUsesAccount,
} from "@/electron-main/dictation/account-offer";
import {
  cancelDictationDownload,
  dictateHere,
  declineDictationOffer,
  dictationHereState,
  dictationPress,
  downloadDictationModel,
  engineRunsHere,
  finishHere,
  hearHere,
  removeDictationModel,
} from "@/electron-main/dictation/dictation-here";
import { publisher } from "@/electron-main/rpc/publisher";
import { liveRead } from "@instrument-org/workspace/rpc";
import { holdDictation } from "@/electron-main/lib/dictation-in-progress";
import {
  microphoneAccess,
  openMicrophoneSettings,
  requestMicrophoneAccess,
} from "@/electron-main/lib/microphone-access";
import { canRelaunch, relaunchApp } from "@/electron-main/lib/relaunch";
import { base } from "@/electron-main/rpc/base";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { showPrivacyPaneSteps } from "@/electron-main/windows/privacy-pane-steps";
import {
  DictationLanguageSchema,
  DictationMicrophoneSchema,
  DictationSurfaceSchema,
} from "@/shared/dictation";
import { SPEECH_MODEL_IDS } from "@instrument-org/workspace/speech-model";
import { z } from "zod";

const SpeechModelIdSchema = z.enum(SPEECH_MODEL_IDS);

/**
 * Turns one recording into text. The recording arrives whole, as a Blob,
 * which the RPC link carries as binary rather than as JSON. The language is
 * the one picked in Settings, read here so the renderer never has to.
 */
const transcribe = base
  .input(
    z.object({
      audio: z.instanceof(Blob),
      surface: DictationSurfaceSchema,
    }),
  )
  .handler(({ input, signal }) =>
    transcribeDictation({
      audio: input.audio,
      language: getMachinePreferences().get("dictationLanguage"),
      signal,
      surface: input.surface,
    }),
  );

/**
 * Opens a live stream for a take and yields what it hears, closing it when
 * the caller stops listening. Its first event is `open`, with the id the
 * take's audio goes to, or `unavailable`.
 */
const listen = base
  .input(z.object({ surface: DictationSurfaceSchema }))
  .handler(async function* ({ input, signal }) {
    yield* listenForDictation({
      language: getMachinePreferences().get("dictationLanguage"),
      signal,
      surface: input.surface,
    });
  });

/**
 * Held open for as long as a take records, so quitting can ask first. It
 * yields nothing; the caller ends it by aborting, and a window that goes away
 * ends it too.
 */
const recording = base.handler(async function* ({ signal }) {
  await holdDictation(signal);
  yield* [];
});

/** The next stretch of a live take's audio, as the recorder wrote it. */
const feed = base
  .input(z.object({ chunk: z.instanceof(Blob), id: z.string() }))
  .handler(({ input }) => {
    feedDictation(input.id, input.chunk);
  });

/** Stop for a live take: the stream settles its last words and ends. */
const finish = base.input(z.object({ id: z.string() })).handler(({ input }) => {
  finishDictation(input.id);
});

/**
 * Dictation on this computer: its own calls, so a recording that belongs here
 * has no way to the ones that upload.
 */
const here = {
  /** What is wrong with dictation here, when the account is to be offered for it now. */
  accountOffer: base.handler(() => dueAccountOffer()),
  accountOfferShown: base.handler(() => {
    noteAccountOfferShown();
  }),
  cancelDownload: base
    .input(z.object({ model: SpeechModelIdSchema }))
    .handler(({ input }) => cancelDictationDownload(input.model)),
  /** Not now, on the microphone's offer of a download. */
  declineOffer: base.handler(() => declineDictationOffer()),
  /** Starts a model's download, or picks a stopped one up; how it goes is in `live.state`. */
  download: base
    .errors({ UNSUPPORTED_PLATFORM: {} })
    .input(z.object({ model: SpeechModelIdSchema }))
    .handler(async ({ errors, input }) => {
      if (!(await downloadDictationModel(input.model))) {
        throw errors.UNSUPPORTED_PLATFORM();
      }
    }),
  /** The next stretch of a take's audio: 16 kHz mono floats. */
  feed: base
    .input(z.object({ id: z.string(), samples: z.instanceof(Blob) }))
    .handler(({ input }) => hearHere(input.id, input.samples)),
  finish: base.input(z.object({ id: z.string() })).handler(({ input }) => {
    finishHere(input.id);
  }),
  /** Yields a take's words, throwing it away when the caller stops listening. */
  listen: base
    .input(z.object({ language: DictationLanguageSchema.optional() }))
    .handler(async function* ({ input, signal }) {
      yield* dictateHere(input.language, signal);
    }),
  live: {
    state: base.handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("dictation.model-changed", { signal })],
        read: dictationHereState,
      });
    }),
  },
  remove: base
    .input(z.object({ model: SpeechModelIdSchema }))
    .handler(({ input }) => removeDictationModel(input.model)),
  /** Whether the engine runs on this computer, asked before offering the download. */
  runs: base.handler(() => engineRunsHere()),
};

/**
 * Where the take a press is about to start is turned into words, and whether
 * to offer the download first. Read here rather than from what the window
 * last heard, so a recording that belongs on this computer is never uploaded
 * because a window had not caught up.
 */
const press = base.handler(() => dictationPress());

/** Picks the microphone dictation records from; none means the system default. */
const setMicrophone = base
  .input(z.object({ microphone: DictationMicrophoneSchema.optional() }))
  .handler(({ input }) => {
    const store = getMachinePreferences();
    if (input.microphone === undefined) {
      store.delete("dictationMicrophone");
    } else {
      store.set("dictationMicrophone", input.microphone);
    }
  });

/** Picks the language dictation listens for; none means detect it. */
const setLanguage = base
  .input(z.object({ language: DictationLanguageSchema.optional() }))
  .handler(({ input }) => {
    const store = getMachinePreferences();
    if (input.language === undefined) {
      store.delete("dictationLanguage");
    } else {
      store.set("dictationLanguage", input.language);
    }
  });

/**
 * Whether dictation uses the account where this computer could read it too,
 * which also answers the offer of it.
 */
const setUsesAccount = base
  .input(z.object({ on: z.boolean() }))
  .handler(({ input }) => {
    setDictationUsesAccount(input.on);
  });

/** Whether dictation plays a sound as it starts and stops. */
const setSounds = base
  .input(z.object({ on: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("dictationSounds", input.on);
  });

/** Where the system stands on the app using the microphone, and the ways to change it. */
const access = {
  /** Granted, denied, restricted, never asked, or `reopen`; `unsupported` on Linux. */
  status: base.handler(() => microphoneAccess()),
  /** The system's prompt when nobody has answered it; the standing answer otherwise. */
  request: base.handler(() => requestMicrophoneAccess()),
  /** The system's microphone privacy settings, where a refusal is undone. */
  openSettings: base.handler(async ({ context }) => {
    const answer = await openMicrophoneSettings();
    if (answer.opened) {
      showPrivacyPaneSteps(
        "Microphone",
        getCallingWindow(context.webContentsId),
      );
    }
    return answer;
  }),
  /**
   * Quits and starts again, asking about running work first, so macOS's
   * new answer reaches the app.
   */
  reopen: base.handler(async () =>
    canRelaunch()
      ? await relaunchApp({ beforeRestart: () => undefined })
      : "unsupported",
  ),
};

export const dictation = {
  access,
  feed,
  finish,
  here,
  listen,
  press,
  recording,
  setLanguage,
  setMicrophone,
  setSounds,
  setUsesAccount,
  transcribe,
};
