import { type EngineEvent } from "@/dictation-engine/protocol";
import { type SpeechModelId } from "@instrument-org/workspace/speech-model";
import { beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  arrive: (_isReady: boolean): void => undefined,
  cancel: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
}));
const preferences = vi.hoisted(() => new Map<string, string>());
/** The engine's process, played by the test. */
const engine = vi.hoisted(() => ({
  end: (_code: number): void => undefined,
  say: (_event: unknown): void => undefined,
}));

vi.mock("./model-download", () => ({
  ModelDownload: class {
    cancel = model.cancel;
    download = model.download;
    remove = model.remove;
    status = () => Promise.resolve({ kind: "absent" });
  },
  pinnedModel: (id: string) => id,
  removeStrayModels: vi.fn(),
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => preferences,
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => new Map(),
}));
vi.mock("@/electron-main/lib/resource-path", () => ({
  getResourcePath: (name: string) => name,
}));
vi.mock("@/electron-main/lib/runtime-dir", () => ({
  getRuntimeDir: () => "runtime",
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@instrument-org/workspace/electron", () => ({
  runtimeLayout: () => ({ dictation: "dictation" }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: {} }));
vi.mock("electron", () => ({
  app: {
    getAppPath: () => "app",
    getPreferredSystemLanguages: () => ["fr-FR"],
    getVersion: () => "1.0.0",
  },
  utilityProcess: {
    fork: () => ({
      kill: vi.fn(),
      on: (_name: "message", listener: (event: unknown) => void) => {
        engine.say = listener;
      },
      once: (_name: "exit", listener: (code: number) => void) => {
        engine.end = listener;
      },
      postMessage: vi.fn(),
    }),
  },
}));

const ready: EngineEvent = { device: "CPU", loadMs: 1, type: "ready" };

/** Whether the engine runs is asked once per run, so each test is a run. */
async function start(which: SpeechModelId = "european") {
  vi.resetModules();
  const { downloadDictationModel } = await import("./dictation-here");
  const started = downloadDictationModel(which);
  await vi.waitFor(() => {
    expect(model.download).toHaveBeenCalled();
  });
  return { started };
}

beforeEach(() => {
  preferences.clear();
  model.download.mockReset().mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        model.arrive = resolve;
      }),
  );
  model.cancel.mockReset().mockImplementation(() => {
    model.arrive(false);
    return Promise.resolve();
  });
  model.remove.mockReset().mockResolvedValue(undefined);
});

describe("downloadDictationModel", () => {
  it("cancels the download once the engine turns out not to run", async () => {
    const { started } = await start();
    engine.end(1);
    expect(await started).toBe(false);
    expect(model.cancel).toHaveBeenCalled();
    expect(preferences.has("dictationLanguage")).toBe(false);
  });

  it("removes a model that arrived before the engine said it can't run", async () => {
    const { started } = await start();
    model.arrive(true);
    await vi.waitFor(() => {
      expect(preferences.get("dictationLanguage")).toBe("fr");
    });
    engine.end(1);
    expect(await started).toBe(false);
    expect(model.remove).toHaveBeenCalled();
    expect(preferences.has("dictationLanguage")).toBe(false);
  });

  it("keeps the download and picks the computer's language when the engine runs", async () => {
    const { started } = await start();
    engine.say(ready);
    engine.end(0);
    expect(await started).toBe(true);
    expect(model.cancel).not.toHaveBeenCalled();
    model.arrive(true);
    await vi.waitFor(() => {
      expect(preferences.get("dictationLanguage")).toBe("fr");
    });
  });

  it("leaves a language picked while it downloaded", async () => {
    const { started } = await start();
    preferences.set("dictationLanguage", "de");
    engine.say(ready);
    engine.end(0);
    model.arrive(true);
    await started;
    expect(preferences.get("dictationLanguage")).toBe("de");
  });

  it("leaves Auto-detect on for a download that is not for the computer's language", async () => {
    const { started } = await start("multilingual");
    engine.say(ready);
    engine.end(0);
    model.arrive(true);
    await started;
    expect(preferences.has("dictationLanguage")).toBe(false);
  });
});
