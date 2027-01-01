import { type EngineEvent } from "@/dictation-engine/protocol";
import { type SpeechModelId } from "@instrument-org/workspace/speech-model";
import { offeredLanguage } from "@/shared/dictation";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  arrive: (_isReady: boolean): void => undefined,
  cancel: vi.fn(),
  download: vi.fn(),
  recheck: vi.fn(),
  remove: vi.fn(),
}));
const preferences = vi.hoisted(() => new Map<string, unknown>());
const account = vi.hoisted(() => ({ hasToken: true, network: "online" }));
const machine = vi.hoisted(() => new Map<string, unknown>());
/** The models whose file is here. */
const here = vi.hoisted(() => new Set<string>());
/** The engine's process, played by the test. */
const engine = vi.hoisted(() => ({
  end: (_code: number): void => undefined,
  say: (_event: unknown): void => undefined,
  /** What the last one was started with. */
  start: "",
}));

vi.mock("./model-download", () => ({
  ModelDownload: class {
    cancel = model.cancel;
    download = model.download;
    recheck = model.recheck;
    remove = model.remove;
    readonly #model: string;
    constructor({ model: id }: { model: string }) {
      this.#model = id;
    }
    status = () =>
      Promise.resolve({ kind: here.has(this.#model) ? "ready" : "absent" });
  },
  pinnedModel: (id: string) => id,
  removeStrayModels: vi.fn(),
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => preferences,
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => machine,
}));
vi.mock("@/electron-main/lib/network-status", () => ({
  getNetworkStatus: () => account.network,
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  hasToken: () => account.hasToken,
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
vi.mock("@instrument-org/workspace/launch", () => ({
  runtimeLayout: () => ({ dictation: "dictation" }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("electron", () => ({
  app: {
    getAppPath: () => "app",
    getPreferredSystemLanguages: () => ["fr-FR"],
    getVersion: () => "1.0.0",
  },
  utilityProcess: {
    fork: (_path: string, [argument = ""]: string[]) => {
      engine.start = argument;
      return {
        kill: vi.fn(),
        on: (_name: "message", listener: (event: unknown) => void) => {
          engine.say = listener;
        },
        once: (_name: "exit", listener: (code: number) => void) => {
          engine.end = listener;
        },
        postMessage: vi.fn(),
      };
    },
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
  machine.clear();
  here.clear();
  account.hasToken = true;
  account.network = "online";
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

  it("loads the model once it is here, before anything is recorded", async () => {
    const { started } = await start();
    engine.say(ready);
    engine.end(0);
    await started;
    // Only the start that asked whether the engine runs so far.
    engine.start = "";
    model.arrive(true);
    await vi.waitFor(() => {
      expect(engine.start).not.toBe("");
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

describe("dictationPress", () => {
  /** What a press meets in a new run of the app. */
  const press = async () => {
    vi.resetModules();
    return (await import("./dictation-here")).dictationPress();
  };

  it("offers a download until it is answered, on this computer alone", async () => {
    expect(await press()).toEqual({ offer: { isDue: true }, place: "account" });
    const { declineDictationOffer } = await import("./dictation-here");
    await declineDictationOffer();
    expect(await press()).toEqual({
      offer: { isDue: false },
      place: "account",
    });
  });

  it("offers a model that was here again before anything is uploaded, whatever was answered", async () => {
    const { started } = await start();
    engine.say(ready);
    engine.end(0);
    model.arrive(true);
    await started;
    here.add("european");
    expect(await press()).toEqual({ language: "fr", place: "here" });
    // As an update that pins another file leaves it.
    here.clear();
    expect(await press()).toMatchObject({ offer: { isDue: true } });
    const { declineDictationOffer } = await import("./dictation-here");
    await declineDictationOffer();
    expect(await press()).toMatchObject({ offer: { isDue: false } });
  });

  it("goes to the account once that is picked, and stays here while it can't be reached", async () => {
    here.add("english");
    preferences.set("dictationLanguage", "en");
    preferences.set("dictationUsesAccount", true);
    const byAccount = { canReadHere: true, language: "en", place: "account" };
    const byThisComputer = { language: "en", place: "here" };
    expect(await press()).toEqual(byAccount);
    account.network = "offline";
    expect(await press()).toEqual(byThisComputer);
    account.network = "online";
    account.hasToken = false;
    expect(await press()).toEqual(byThisComputer);
  });

  it("does not offer a missing model again to someone who picked the account", async () => {
    machine.set("dictationModelsKept", ["european"]);
    machine.set("dictationOfferAnswered", true);
    preferences.set("dictationLanguage", "fr");
    preferences.set("dictationUsesAccount", true);
    expect(await press()).toMatchObject({ offer: { isDue: false } });
  });

  it("comes back here once a download is asked for", async () => {
    preferences.set("dictationUsesAccount", true);
    await start();
    expect(preferences.has("dictationUsesAccount")).toBe(false);
  });

  it("does not offer again what the person removed", async () => {
    machine.set("dictationModelsKept", ["european"]);
    machine.set("dictationOfferAnswered", true);
    preferences.set("dictationLanguage", "fr");
    expect(await press()).toMatchObject({ offer: { isDue: true } });
    const { removeDictationModel } = await import("./dictation-here");
    await removeDictationModel("european");
    expect(await press()).toMatchObject({ offer: { isDue: false } });
  });

  it("keeps offering Auto-detect's own model to someone who had it", async () => {
    machine.set("dictationModelsKept", ["multilingual"]);
    vi.resetModules();
    const { dictationHereState } = await import("./dictation-here");
    expect(
      offeredLanguage({ language: undefined, ...(await dictationHereState()) }),
    ).toBeUndefined();
  });
});

describe("a graphics chip that failed", () => {
  const { arch, platform } = process;
  const pretend = (values: { arch: string; platform: string }) => {
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(process, name, { configurable: true, value });
    }
  };
  beforeEach(() => {
    pretend({ arch: "arm64", platform: "darwin" });
    here.add("multilingual");
  });
  afterEach(() => {
    pretend({ arch, platform });
  });

  /** Where Auto-detect is read, and whether its engine keeps off the chip. */
  const autoDetect = async () => {
    vi.resetModules();
    const { dictateHere, dictationPress } = await import("./dictation-here");
    const { place } = await dictationPress();
    const events = dictateHere(undefined, undefined);
    await events.next();
    await events.return(undefined);
    // `as`: JSON.parse gives any.
    const { processorOnly } = JSON.parse(engine.start) as {
      processorOnly: boolean;
    };
    return { place, processorOnly };
  };
  const learnedOn = `1.0.0 ${os.cpus()[0]?.model ?? ""}`;

  it.each([
    ["for another model", { chipFailures: { english: 2 }, learnedOn }],
    ["once", { chipFailures: { multilingual: 1 }, learnedOn }],
    [
      "for every model, as an earlier build wrote it",
      { learnedOn, processorOnly: true },
    ],
    ["in another build", { chipFailures: { multilingual: 2 }, learnedOn: "0" }],
  ])("%s leaves Auto-detect on the chip", async (_, stored) => {
    machine.set("dictationEngine", stored);
    expect(await autoDetect()).toEqual({
      place: "here",
      processorOnly: false,
    });
  });

  it("twice moves Auto-detect to the processor, never to the account", async () => {
    machine.set("dictationEngine", {
      chipFailures: { multilingual: 2 },
      learnedOn,
    });
    expect(await autoDetect()).toEqual({
      place: "here",
      processorOnly: true,
    });
  });

  it("for one model is not forgotten when another's is learned", async () => {
    machine.set("dictationEngine", {
      chipFailures: { multilingual: 2 },
      learnedOn,
    });
    vi.resetModules();
    const { dictateHere, finishHere } = await import("./dictation-here");
    const events = dictateHere("en", undefined);
    const opened = await events.next();
    const id = opened.value?.type === "open" ? opened.value.id : "";
    engine.end(11);
    finishHere(id);
    engine.say({ ms: 1, seconds: 1, take: id, text: "Hi.", type: "text" });
    expect((await events.next()).value).toEqual({ text: "Hi.", type: "text" });
    await events.return(undefined);
    expect(machine.get("dictationEngine")).toMatchObject({
      chipFailures: { english: 1, multilingual: 2 },
    });
  });
});

it("checks the model's file once the engine can't load it", async () => {
  here.add("english");
  vi.resetModules();
  const { dictateHere } = await import("./dictation-here");
  const events = dictateHere("en", undefined);
  await events.next();
  expect(model.recheck).not.toHaveBeenCalled();
  engine.say({ message: "not a model", type: "unusable" });
  expect(model.recheck).toHaveBeenCalledOnce();
  await events.return(undefined);
});

describe("the wait for a recording's words", () => {
  /** Notes how a recording went whose Done was `waitMs` ago when `end` ends it. */
  const recentAfter = async (
    waitMs: number,
    end: (take: string, abort: AbortController) => void,
  ) => {
    vi.resetModules();
    const { dictateHere, finishHere } = await import("./dictation-here");
    const abort = new AbortController();
    const events = dictateHere("en", abort.signal);
    const opened = await events.next();
    const id = opened.value?.type === "open" ? opened.value.id : "";
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    finishHere(id);
    now.mockReturnValue(1000 + waitMs);
    const last = events.next();
    end(id, abort);
    await last;
    now.mockRestore();
    await events.return(undefined);
    return machine.get("dictationAccountOffer");
  };

  it("is noted as the words come, or as the person gives up on them", async () => {
    const land = (take: string) => {
      engine.say({ ms: 1, seconds: 1, take, text: "Hi.", type: "text" });
    };
    expect(await recentAfter(400, land)).toEqual({ recent: ["fine"] });
    expect(
      await recentAfter(6000, (_take, abort) => {
        abort.abort();
      }),
    ).toEqual({ recent: ["fine", "slow"] });
  });
});
