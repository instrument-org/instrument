// Runs in the page's audio thread: hands the microphone's samples to the
// page a tenth of a second at a time (`dictation-capture.ts`).

// The audio thread's own globals, which TypeScript's DOM library leaves out.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor,
): void;

const SAMPLES_A_MESSAGE = 1600;

class DictationSamples extends AudioWorkletProcessor {
  #filled = 0;
  #samples = new Float32Array(SAMPLES_A_MESSAGE);

  constructor() {
    super();
    // Any message is Stop: what is held goes out, then word that it was all.
    this.port.onmessage = () => {
      this.#post();
      this.port.postMessage("end");
    };
  }

  process([input]: Float32Array[][]): boolean {
    for (const sample of input?.[0] ?? []) {
      this.#samples[this.#filled] = sample;
      this.#filled += 1;
      if (this.#filled === SAMPLES_A_MESSAGE) {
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
