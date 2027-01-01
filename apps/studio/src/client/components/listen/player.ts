import { type SpokenPiece } from "@/client/components/listen/spoken-words";
import { logger } from "@/client/lib/logger";
import { players } from "@/client/lib/media-players";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  LEAD_SECONDS,
  type ReadingKind,
  readingUrl,
  type VoiceDownload,
} from "@/shared/listen";
import {
  type SpeechPiece,
  speechPieces,
  type SpeechSpeed,
  type SpeechVoiceId,
} from "@instrument-org/shared/speech";
import { type ChatId } from "@instrument-org/workspace/client";
import { atom, getDefaultStore } from "jotai";

import { type PieceFinder } from "./listen-from-here";
import { ReadingLengths } from "./reading-lengths";

/** The reply this window reads aloud, or the voice it tries out, as its controls show it. */
export interface Listening {
  /** How far the voice's download is, while it waits for one. */
  download?: VoiceDownload | undefined;
  isPlaying: boolean;
  /** Seconds in, at the reading's own speed. */
  position: number;
  /** Seconds in all: an estimate until every word is made, and 0 until its words and voice are ready. */
  total: number;
}

export interface ListeningToReply extends Listening {
  chatId: ChatId;
  /** The reply's last message. */
  replyId: string;
}

export const listeningAtom = atom<ListeningToReply | undefined>(undefined);
const sampleAtom = atom<
  undefined | { download: VoiceDownload | undefined; voice: SpeechVoiceId }
>(undefined);
/** The voice whose sample plays. */
export const sampledVoiceAtom = atom((get) => get(sampleAtom)?.voice);
/** Whether that sample waits for its voice to download. */
export const isSampleDownloadingAtom = atom(
  (get) => get(sampleAtom)?.download !== undefined,
);
/** The download this window waits for before it reads aloud. */
export const voiceDownloadAtom = atom(
  (get) => get(sampleAtom)?.download ?? get(listeningAtom)?.download,
);

/** A voice that couldn't be downloaded, until something else is to be read. */
const NOT_DOWNLOADED_TOAST_ID = "voice-not-downloaded";

/** How often the timeline moves, which a sound says itself only four times a second. */
const TICK_MS = 100;

interface ReadingPiece extends SpeechPiece {
  /** Its first words as the page shows them, empty for the rest of a long paragraph. */
  shown: string;
}

/**
 * One reading and the sound element it plays through. Its sound comes from
 * main as it is made (`electron-main/lib/listen.ts`), in a source that starts
 * at a piece: going to words that are not made yet takes a new source, so
 * those are made next.
 */
class Reading {
  readonly #audio = new Audio();
  readonly #kind: ReadingKind;
  readonly #lengths: ReadingLengths;
  readonly #onChange: (now: Listening | undefined) => void;
  readonly #pieces: readonly ReadingPiece[];
  #calling = new AbortController();
  #download: VoiceDownload | undefined;
  #id: string | undefined;
  /** Whether a voice has been ready for it: another picked as it reads leaves its controls up. */
  #hasBegun = false;
  /** Whether it plays as soon as it can. */
  #isWanted = true;
  /** The piece the source starts at, and where in seconds it is to go once it can. */
  #from = 0;
  #goingTo: number | undefined;
  #tick: ReturnType<typeof setInterval> | undefined;

  constructor({
    from,
    kind,
    onChange,
    pieces,
    speed,
    voice,
  }: {
    from: number;
    kind: ReadingKind;
    onChange: (now: Listening | undefined) => void;
    pieces: readonly ReadingPiece[];
    speed: SpeechSpeed;
    voice: SpeechVoiceId;
  }) {
    this.#kind = kind;
    this.#onChange = onChange;
    this.#pieces = pieces;
    this.#lengths = new ReadingLengths(pieces);
    this.setSpeed(speed);
    players.add(this.#audio);
    this.#audio.addEventListener("loadedmetadata", () => {
      this.#audio.currentTime = LEAD_SECONDS + (this.#goingTo ?? 0);
      this.#goingTo = undefined;
      this.#playIfWanted();
    });
    this.#audio.addEventListener("play", () => {
      // Played by something other than its own controls, such as the media keys.
      this.#isWanted = true;
      this.#changed();
      for (const other of players) {
        if (other !== this.#audio && !other.paused) {
          other.pause();
        }
      }
    });
    // The media keys, or another player here that started.
    this.#audio.addEventListener("pause", () => {
      if (this.#audio.paused) {
        this.#isWanted = false;
        this.#changed();
      }
    });
    this.#audio.addEventListener("error", () => {
      // A source left for another says so too, once it has no address.
      if (this.#audio.error && this.#audio.src) {
        this.#fail(this.#audio.error);
      }
    });
    this.#open(from, 0, voice);
  }

  get piece() {
    return this.#lengths.at(this.#position()).piece;
  }

  pause() {
    this.#isWanted = false;
    this.#audio.pause();
    this.#changed();
  }

  play() {
    this.#isWanted = true;
    this.#playIfWanted();
    this.#changed();
  }

  /** Goes to a place in the whole reading, in seconds. */
  seek(to: number) {
    const position = Math.max(0, to);
    if (this.#lengths.isAllMadeFrom(0) && position >= this.#lengths.total) {
      this.stop();
      return;
    }
    const { offset, piece } = this.#lengths.at(position);
    const isInSource =
      piece >= this.#from && this.#lengths.isMadeBetween(this.#from, piece);
    if (!isInSource) {
      this.#setSource(piece, offset);
    } else if (this.#goingTo === undefined) {
      this.#audio.currentTime =
        LEAD_SECONDS + position - this.#lengths.before(this.#from);
    } else {
      this.#goingTo = position - this.#lengths.before(this.#from);
    }
    this.#changed();
  }

  setSpeed(speed: SpeechSpeed) {
    // A new source goes back to the default rate.
    this.#audio.defaultPlaybackRate = speed;
    this.#audio.playbackRate = speed;
  }

  /** Reads on in another voice, from the start of the paragraph it is in. */
  setVoice(voice: SpeechVoiceId) {
    const { piece } = this;
    this.#calling.abort();
    this.#lengths.clear();
    this.#open(piece, 0, voice);
  }

  stop() {
    this.#calling.abort();
    clearInterval(this.#tick);
    players.delete(this.#audio);
    this.#audio.pause();
    this.#audio.removeAttribute("src");
    this.#audio.load();
    this.#onChange(undefined);
  }

  toggle() {
    if (this.#isWanted) {
      this.pause();
    } else {
      this.play();
    }
  }

  #open(from: number, offset: number, voice: SpeechVoiceId) {
    toast.dismiss(NOT_DOWNLOADED_TOAST_ID);
    this.#download = undefined;
    this.#id = undefined;
    this.#from = from;
    this.#goingTo = offset;
    this.#audio.removeAttribute("src");
    this.#audio.load();
    const calling = new AbortController();
    this.#calling = calling;
    void this.#hear(voice, calling.signal).catch((error: unknown) => {
      if (!calling.signal.aborted) {
        this.#fail(error);
      }
    });
    this.#changed();
  }

  async #hear(voice: SpeechVoiceId, signal: AbortSignal) {
    const events = await rpcClient.listen.read.call(
      {
        from: this.#from,
        kind: this.#kind,
        pieces: this.#pieces.map(({ pause, text }) => ({ pause, text })),
        voice,
      },
      { signal },
    );
    for await (const event of events) {
      if (signal.aborted) {
        return;
      }
      switch (event.type) {
        case "begun": {
          this.#download = undefined;
          this.#hasBegun = true;
          this.#id = event.id;
          this.#setSource(this.#from, this.#goingTo ?? 0);
          this.#changed();
          break;
        }
        case "downloading": {
          this.#download = event.download;
          this.#changed();
          break;
        }
        case "failed": {
          this.#fail(new Error("The voice could not be made"));
          return;
        }
        case "interrupted": {
          this.pause();
          break;
        }
        case "made": {
          this.#lengths.made(event.piece, event.seconds);
          this.#changed();
          break;
        }
        case "notDownloaded": {
          this.stop();
          toast.error(
            event.needsMb === undefined
              ? "Couldn’t download the voice"
              : "There isn’t enough space for the voice",
            {
              description:
                event.needsMb === undefined
                  ? "Check your connection, then try again."
                  : `Free up ${event.needsMb} MB, then try again.`,
              id: NOT_DOWNLOADED_TOAST_ID,
            },
          );
          return;
        }
        case "replaced": {
          this.stop();
          return;
        }
      }
    }
  }

  #setSource(piece: number, offset: number) {
    this.#from = piece;
    this.#goingTo = offset;
    if (this.#id !== undefined) {
      this.#audio.src = readingUrl(this.#id, piece);
    }
  }

  #playIfWanted() {
    if (this.#isWanted && this.#goingTo === undefined) {
      this.#audio.play().catch(() => undefined);
    }
  }

  #position() {
    const inSource =
      this.#goingTo ?? Math.max(0, this.#audio.currentTime - LEAD_SECONDS);
    return Math.min(
      this.#lengths.before(this.#from) + inSource,
      this.#lengths.total,
    );
  }

  /** Tells what shows it where it is, and ends it past its last word. */
  #changed() {
    if (this.#calling.signal.aborted) {
      return;
    }
    const position = this.#position();
    const { total } = this.#lengths;
    if (this.#lengths.isAllMadeFrom(this.#from) && position >= total) {
      this.stop();
      return;
    }
    if (this.#kind === "sample" && !this.#isWanted) {
      // A line this short has no way to go on from a pause.
      this.stop();
      return;
    }
    if (this.#isWanted) {
      this.#tick ??= setInterval(() => {
        this.#changed();
      }, TICK_MS);
    } else {
      clearInterval(this.#tick);
      this.#tick = undefined;
    }
    this.#onChange({
      download: this.#download,
      isPlaying: this.#isWanted,
      position,
      total: this.#hasBegun ? total : 0,
    });
  }

  #fail(error: unknown) {
    logger.error("Could not read aloud", error);
    this.stop();
    toast.error(
      this.#kind === "reply"
        ? "Couldn’t play this reply"
        : "Couldn’t play this voice",
      { cause: error },
    );
  }
}

const store = getDefaultStore();
let reply: Reading | undefined;
let sample: Reading | undefined;
/** The newest press of Listen, so an older one still reading the words gives way. */
let asked = 0;

interface Choices {
  speed: SpeechSpeed;
  voice: SpeechVoiceId;
}

/**
 * Reads a reply aloud, from the start or from the paragraph `from` finds, in
 * place of whatever this window was reading.
 */
export async function listenTo({
  chatId,
  from,
  replyId,
  speed,
  text,
  voice,
}: Choices & {
  chatId: ChatId;
  /** Finds the piece to start at, given each one's first words as the page shows them. */
  from?: PieceFinder | undefined;
  replyId: string;
  /** The reply as it was written. */
  text: string;
}) {
  asked += 1;
  const ask = asked;
  reply?.stop();
  const show = (now: Listening | undefined) => {
    store.set(listeningAtom, now && { ...now, chatId, replyId });
  };
  // Shown at the press; the words take a moment to be read.
  show({ isPlaying: true, position: 0, total: 0 });
  try {
    const [{ spokenPieces }, { otherLanguageOf }] = await Promise.all([
      import("./spoken-words"),
      import("./other-language"),
    ]);
    const spoken = await spokenPieces(text);
    const language = await otherLanguageOf(
      spoken.map((piece) => piece.text).join("\n"),
    );
    if (ask !== asked) {
      return;
    }
    if (language !== undefined || spoken.length === 0) {
      show(undefined);
      toast.error(
        language === undefined
          ? "There’s nothing to read in this reply"
          : `Listen isn’t available in ${language} yet`,
      );
      return;
    }
    const pieces = spoken.flatMap(inPieces);
    const started = new Reading({
      from: from?.(pieces.map(({ shown }) => shown)) ?? 0,
      kind: "reply",
      onChange: (now) => {
        if (now) {
          show(now);
        } else if (reply === started) {
          reply = undefined;
          show(undefined);
        }
      },
      pieces,
      speed,
      voice,
    });
    reply = started;
  } catch (error) {
    if (ask === asked) {
      show(undefined);
      toast.error("Couldn’t play this reply", { cause: error });
    }
  }
}

function inPieces({ shown, text }: SpokenPiece): ReadingPiece[] {
  return speechPieces(text).map((piece, index) => ({
    ...piece,
    shown: index === 0 ? shown : "",
  }));
}

/** The controls of the reply being read. */
export const listening = {
  pause: () => {
    reply?.pause();
  },
  seek: (to: number) => {
    reply?.seek(to);
  },
  setSpeed: (speed: SpeechSpeed) => {
    reply?.setSpeed(speed);
  },
  setVoice: (voice: SpeechVoiceId) => {
    reply?.setVoice(voice);
  },
  skip: (seconds: number) => {
    const now = store.get(listeningAtom);
    if (now) {
      reply?.seek(now.position + seconds);
    }
  },
  stop: () => {
    asked += 1;
    reply?.stop();
    store.set(listeningAtom, undefined);
  },
  toggle: () => {
    reply?.toggle();
  },
};

/** Reads a line in a voice, or stops the one being read. */
export function playSample(voice: SpeechVoiceId, line: string) {
  const isStopping = store.get(sampledVoiceAtom) === voice;
  stopSample();
  if (isStopping) {
    return;
  }
  const started = new Reading({
    from: 0,
    kind: "sample",
    onChange: (now) => {
      if (now) {
        store.set(sampleAtom, { download: now.download, voice });
      } else if (sample === started) {
        stopSample();
      }
    },
    pieces: speechPieces(line).map((piece) => ({ ...piece, shown: "" })),
    speed: 1,
    voice,
  });
  sample = started;
}

export function stopSample() {
  const stopping = sample;
  sample = undefined;
  stopping?.stop();
  store.set(sampleAtom, undefined);
}
