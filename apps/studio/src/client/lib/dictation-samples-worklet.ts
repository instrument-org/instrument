// Runs in the page's audio thread: hands the microphone's samples to the
// page a tenth of a second at a time, and after Stop a frame at a time, so the
// page can end the recording the moment the last word is over
// (`dictation-capture.ts`).

// The audio thread's own globals, which TypeScript's DOM library leaves out.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor,
): void;

/** Room for a tenth of a second. */
const MOST_SAMPLES = 1600;
const SAMPLES_AFTER_STOP = 320;

class DictationSamples extends AudioWorkletProcessor {
  #filled = 0;
  #samplesAMessage = MOST_SAMPLES;
  #samples = new Float32Array(MOST_SAMPLES);

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<"end" | "stop">) => {
      this.#post();
      if (data === "stop") {
        this.#samplesAMessage = SAMPLES_AFTER_STOP;
      } else {
        // Word that what just went out was all.
        this.port.postMessage("end");
      }
    };
  }

  process([input]: Float32Array[][]): boolean {
    for (const sample of input?.[0] ?? []) {
      this.#samples[this.#filled] = sample;
      this.#filled += 1;
      if (this.#filled === this.#samplesAMessage) {
        this.#post();
      }
    }
    return true;
  }

  #post(): void {
    this.port.postMessage(this.#samples.slice(0, this.#filled));
    this.#filled = 0;
  }
}

registerProcessor("dictation-samples", DictationSamples);
