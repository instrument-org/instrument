import { ReleaseTail } from "@/client/lib/dictation-release-tail";
import samplesWorkletUrl from "./dictation-samples-worklet.ts?worker&url";

/** What the speech model on this computer hears at. */
const SPEECH_SAMPLE_RATE = 16_000;
/** How long Stop waits for a microphone that hands on nothing more. */
const TAIL_TIMEOUT_MS = 1000;
/** What the recorder writes, and what the API is told it is getting. */
const RECORDING_MIME_TYPE = "audio/webm;codecs=opus";
/** The rate the API estimates a recording's length by, and caps its size from. */
const RECORDING_BITS_PER_SECOND = 32_000;

/** Why the microphone could not be opened, in the terms a toast speaks. */
export class MicrophoneError extends Error {
  readonly kind:
    | "capture-failed"
    | "microphone-busy"
    | "microphone-refused"
    | "no-microphone";

  constructor(kind: MicrophoneError["kind"], options?: ErrorOptions) {
    super(kind, options);
    this.kind = kind;
  }
}

function microphoneErrorOf(error: unknown): MicrophoneError {
  const name = error instanceof DOMException ? error.name : undefined;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError": {
      return new MicrophoneError("microphone-refused", { cause: error });
    }
    case "NotFoundError":
    case "OverconstrainedError": {
      return new MicrophoneError("no-microphone", { cause: error });
    }
    case "AbortError":
    case "NotReadableError": {
      return new MicrophoneError("microphone-busy", { cause: error });
    }
    case undefined:
    default: {
      return new MicrophoneError("capture-failed", { cause: error });
    }
  }
}

async function openMicrophone(deviceId?: string): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        ...(deviceId && { deviceId: { exact: deviceId } }),
      },
    });
  } catch (error) {
    throw microphoneErrorOf(error);
  }
}

function onStreamEnded(stream: MediaStream, callback: () => void): void {
  for (const track of stream.getAudioTracks()) {
    track.addEventListener("ended", callback, { once: true });
  }
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/**
 * One recording from the microphone, for dictation on this computer: plain
 * samples at the rate the speech model hears, each stretch handed on as it is
 * recorded.
 */
export class SampleCapture {
  private readonly startedAt = performance.now();

  private constructor(
    /** The microphone's stream, for anything that wants to listen along. */
    readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly port: MessagePort,
    private readonly tail: ReleaseTail,
  ) {}

  /** Opens the microphone (the default when `deviceId` is not given) and starts recording. */
  static async open(
    deviceId: string | undefined,
    onSamples: (samples: Float32Array<ArrayBuffer>) => void,
  ): Promise<SampleCapture> {
    // What is said before the first sample is lost, so the module loads while
    // the microphone opens, and the speakers, which take about a second to
    // open and have nothing to play, are left out.
    // A variable, since TypeScript's own list of options is without `sinkId`.
    const options = {
      sampleRate: SPEECH_SAMPLE_RATE,
      sinkId: { type: "none" },
    };
    const context = new AudioContext(options);
    const loaded = context.audioWorklet.addModule(samplesWorkletUrl);
    const stream = await openMicrophone(deviceId).catch((error: unknown) => {
      void context.close();
      throw error;
    });
    try {
      await loaded;
      const samples = new AudioWorkletNode(context, "dictation-samples", {
        channelCount: 1,
        channelCountMode: "explicit",
        numberOfOutputs: 0,
      });
      const tail = new ReleaseTail();
      samples.port.onmessage = ({
        data,
      }: MessageEvent<Float32Array<ArrayBuffer> | "end">) => {
        if (data !== "end") {
          tail.hear(data);
          onSamples(data);
        }
      };
      context.createMediaStreamSource(stream).connect(samples);
      await context.resume();
      return new SampleCapture(stream, context, samples.port, tail);
    } catch (error) {
      stopStream(stream);
      void context.close();
      throw microphoneErrorOf(error);
    }
  }

  /** Time since audio started being recorded. */
  elapsedMs(): number {
    return performance.now() - this.startedAt;
  }

  /** Calls back once if the microphone goes away mid-take (unplugged, taken by the system). */
  onEnded(callback: () => void): void {
    onStreamEnded(this.stream, callback);
  }

  /** Stops recording, once the word being said is over and its samples have been handed on. */
  async stop(): Promise<void> {
    this.tail.begin();
    await new Promise<void>((resolve) => {
      let isEnding = false;
      this.port.addEventListener("message", ({ data }) => {
        if (data === "end") {
          resolve();
        } else if (!isEnding && this.tail.isOver) {
          isEnding = true;
          this.port.postMessage("end");
        }
      });
      this.port.postMessage("stop");
      // An audio thread that is gone answers nothing, and has nothing left.
      // oxlint-disable-next-line studio/no-loose-timers -- resolving twice does nothing
      setTimeout(resolve, TAIL_TIMEOUT_MS);
    });
    this.cancel();
  }

  /** Stops recording at once. */
  cancel(): void {
    stopStream(this.stream);
    void this.context.close().catch(() => undefined);
  }
}

/**
 * One recording from the microphone, for the API: a MediaRecorder writing the whole take.
 * Each chunk goes to
 * {@link MicCapture.onChunk} as it is written, for a live stream, and the
 * whole take is kept for an upload once it stops. Only the first chunk
 * carries the container's header, so chunks only make sense in order and
 * from the start.
 */
export class MicCapture {
  private readonly chunks: Blob[] = [];
  private chunkListener: ((chunk: Blob) => void) | undefined;
  private startedAt: number | undefined;
  /**
   * Settles on the recorder's own `stop`, which comes after its last chunk.
   * A recorder can stop by itself, when its track ends, so waiting on its
   * state is not enough: it reads inactive before the last chunk arrives.
   */
  private readonly stopped: Promise<void>;

  private constructor(
    /** The microphone's stream, for anything that wants to listen along. */
    readonly stream: MediaStream,
    private readonly recorder: MediaRecorder,
  ) {
    this.stopped = new Promise((resolve) => {
      recorder.addEventListener(
        "stop",
        () => {
          resolve();
        },
        { once: true },
      );
    });
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) {
        this.chunks.push(event.data);
        this.chunkListener?.(event.data);
      }
    });
  }

  /** Opens the microphone (the default when `deviceId` is not given) and starts recording. */
  static async open(deviceId?: string): Promise<MicCapture> {
    const stream = await openMicrophone(deviceId);
    try {
      const recorder = new MediaRecorder(stream, {
        audioBitsPerSecond: RECORDING_BITS_PER_SECOND,
        mimeType: MediaRecorder.isTypeSupported(RECORDING_MIME_TYPE)
          ? RECORDING_MIME_TYPE
          : undefined,
      });
      const capture = new MicCapture(stream, recorder);
      await new Promise<void>((resolve, reject) => {
        recorder.addEventListener(
          "start",
          () => {
            capture.startedAt = performance.now();
            resolve();
          },
          { once: true },
        );
        recorder.addEventListener("error", reject, { once: true });
        // A timeslice, so a live stream hears the take a quarter second at
        // a time, and a long take is held as chunks rather than one buffer
        // that grows until the end.
        recorder.start(250);
      });
      return capture;
    } catch (error) {
      stopStream(stream);
      throw microphoneErrorOf(error);
    }
  }

  /** Time since audio started being written. */
  elapsedMs(): number {
    return this.startedAt === undefined
      ? 0
      : performance.now() - this.startedAt;
  }

  /**
   * Hands each chunk to `listener` as it is written, starting with the ones
   * already written, so it hears the take whole and in order.
   */
  onChunk(listener: (chunk: Blob) => void): void {
    for (const chunk of this.chunks) {
      listener(chunk);
    }
    this.chunkListener = listener;
  }

  /** Calls back once if the microphone goes away mid-take (unplugged, taken by the system). */
  onEnded(callback: () => void): void {
    onStreamEnded(this.stream, callback);
  }

  /** Stops recording and hands back the whole take. */
  async stop(): Promise<Blob> {
    if (this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
    await this.stopped;
    this.release();
    return new Blob(this.chunks, {
      type: this.recorder.mimeType || RECORDING_MIME_TYPE,
    });
  }

  /** Stops recording and throws the take away. */
  cancel(): void {
    if (this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
    this.chunks.length = 0;
    this.release();
  }

  private release(): void {
    stopStream(this.stream);
  }
}
