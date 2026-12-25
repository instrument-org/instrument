import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MicCapture,
  MicrophoneError,
  SampleCapture,
} from "./dictation-capture";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A MediaRecorder that writes one chunk per stop, delivered after a tick like the real one. */
class FakeRecorder extends EventTarget {
  static instances: FakeRecorder[] = [];
  static failToStart = false;
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  readonly mimeType = "audio/webm;codecs=opus";

  constructor(
    _stream: unknown,
    readonly options: MediaRecorderOptions,
  ) {
    super();
    FakeRecorder.instances.push(this);
  }

  start() {
    if (FakeRecorder.failToStart) {
      throw new DOMException("no", "NotSupportedError");
    }
    this.state = "recording";
    setTimeout(() => this.dispatchEvent(new Event("start")), 0);
  }

  stop() {
    this.endByItself();
  }

  /** What a recorder does when its track ends: inactive at once, the last chunk and `stop` a moment later. */
  endByItself() {
    this.state = "inactive";
    setTimeout(() => {
      const chunk = new Event("dataavailable");
      Object.assign(chunk, { data: new Blob(["last"]) });
      this.dispatchEvent(chunk);
      this.dispatchEvent(new Event("stop"));
    }, 0);
  }
}

const track = { addEventListener: vi.fn(), stop: vi.fn() };

beforeEach(() => {
  FakeRecorder.instances = [];
  FakeRecorder.failToStart = false;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        Promise.resolve({
          getAudioTracks: () => [track],
          getTracks: () => [track],
        }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MicCapture", () => {
  it("records at the bitrate the API sizes uploads by", async () => {
    await MicCapture.open();
    expect(FakeRecorder.instances[0]?.options.audioBitsPerSecond).toBe(32_000);
  });

  it("lets the microphone go when recording fails to start", async () => {
    FakeRecorder.failToStart = true;
    await expect(MicCapture.open()).rejects.toBeInstanceOf(MicrophoneError);
    expect(track.stop).toHaveBeenCalled();
  });

  it("keeps the last chunk of a recorder that stopped by itself", async () => {
    const capture = await MicCapture.open();
    // The track ended: the recorder reads inactive before its last chunk.
    FakeRecorder.instances[0]?.endByItself();
    const audio = await capture.stop();
    expect(await audio.text()).toBe("last");
  });

  it("keeps the last chunk when stopped by hand", async () => {
    const capture = await MicCapture.open();
    await tick();
    const audio = await capture.stop();
    expect(await audio.text()).toBe("last");
  });
});

/** The audio thread, with the real processor in it: what the test says goes through a block at a time. */
class FakeAudioThread {
  readonly #fromPage: unknown[] = [];
  readonly #onPage: ((event: { data: unknown }) => void)[] = [];
  #processor!: {
    port: { onmessage: (event: { data: unknown }) => void };
    process: (inputs: Float32Array[][]) => boolean;
  };
  /** The page's end, which the capture holds. */
  readonly page = {
    addEventListener: (
      _type: string,
      listener: (event: { data: unknown }) => void,
    ) => {
      this.#onPage.push(listener);
    },
    postMessage: (data: unknown) => {
      this.#fromPage.push(data);
    },
    set onmessage(listener: (event: { data: unknown }) => void) {
      this.addEventListener("message", listener);
    },
  };

  async start() {
    const toPage = (data: unknown) => {
      for (const listener of this.#onPage) {
        listener({ data });
      }
    };
    vi.stubGlobal(
      "AudioWorkletProcessor",
      class {
        port = { postMessage: toPage };
      },
    );
    vi.stubGlobal(
      "registerProcessor",
      (_name: string, Processor: new () => never) => {
        this.#processor = new Processor();
      },
    );
    vi.resetModules();
    await import("./dictation-samples-worklet");
  }

  /** `ms` of a tone at `level`, 128 samples at a time, with the page's messages read in between. */
  hear(ms: number, level: number) {
    const samples = Float32Array.from({ length: ms * 16 }, (_, at) =>
      at % 2 === 0 ? level : -level,
    );
    for (let at = 0; at < samples.length; at += 128) {
      for (const data of this.#fromPage.splice(0)) {
        this.#processor.port.onmessage({ data });
      }
      this.#processor.process([[samples.subarray(at, at + 128)]]);
    }
  }
}

describe("SampleCapture", () => {
  const VOICE = 0.1;
  const QUIET = 0.0001;
  let thread: FakeAudioThread;

  beforeEach(async () => {
    thread = new FakeAudioThread();
    await thread.start();
    const { page } = thread;
    vi.stubGlobal(
      "AudioContext",
      class {
        audioWorklet = { addModule: () => Promise.resolve() };
        close = () => Promise.resolve();
        createMediaStreamSource = () => ({ connect: () => {} });
        resume = () => Promise.resolve();
      },
    );
    vi.stubGlobal(
      "AudioWorkletNode",
      class {
        port = page;
      },
    );
  });

  async function record() {
    let heard = 0;
    const capture = await SampleCapture.open(undefined, (samples) => {
      heard += samples.length / 16;
    });
    return {
      heardMs: () => heard,
      stop: () => {
        const stopping = { isDone: false };
        void capture.stop().then(() => {
          stopping.isDone = true;
        });
        return stopping;
      },
    };
  }

  it("records a word that is still being said when Stop is pressed", async () => {
    const take = await record();
    thread.hear(200, QUIET);
    thread.hear(1050, VOICE);
    const stopping = take.stop();
    thread.hear(300, VOICE);
    await tick();
    expect(stopping.isDone).toBe(false);

    // The gap that shows it was over.
    thread.hear(200, QUIET);
    await tick();
    expect(stopping.isDone).toBe(true);
    expect(take.heardMs()).toBeGreaterThanOrEqual(1700);
  });

  it("ends when the audio thread answers nothing", async () => {
    const take = await record();
    thread.hear(1000, VOICE);
    vi.useFakeTimers();
    try {
      const stopping = take.stop();
      await vi.advanceTimersByTimeAsync(1000);
      expect(stopping.isDone).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
