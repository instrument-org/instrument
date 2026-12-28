import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway/schemas";
import {
  DEFAULT_MODEL_SETTING,
  IMAGE_MODEL_SETTING,
  VIDEO_MODEL_SETTING,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { spyOnReports } from "../../test/helpers/report-spy";
import { withTempDir } from "../../test/helpers/temp-dir";
import { ActionLog, actionsDir } from "../actions/log";
import { modelWords } from "../actions/model-words";
import { setAsideDamagedRecord } from "../json-record-file";
import { MACHINE_STATE_FILE_NAME } from "../launch/launch-device-id";
import { type DeviceId } from "../records/device-id";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import {
  openSyncedStore,
  type SyncedStore,
} from "../synced-store/synced-store";
import { loadModelPicks, modelPicks } from "./model-picks";
import { modelPickIn, modelPickKey, saveModelPick } from "./settings-store";

const KIND = "chat-model";
const AUTO = "instrument/auto?provider=instrument&providerConfigId=instrument";
const GPT = "openai/gpt-5.5?provider=chatgpt-account&providerConfigId=chatgpt";
const OPUS = "anthropic/claude-opus-5?provider=anthropic&providerConfigId=key";
const CHOICE = ModelChoiceSchema.parse({
  effort: "high",
  model: "gpt-5.5",
  provider: "chatgpt-account",
});
const PICKED_AT = Date.parse("2026-11-02T10:00:00.000Z");
const EPOCH = new Date(0);

const dir = withTempDir("model-picks");
const machineDir = () => path.join(dir.path, "machine");
type MachineFile = "agentState" | "imageModel" | "preferences" | "videoModel";
const machineFile = (entry: MachineFile) =>
  path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES[entry]);
const write = (entry: MachineFile, content: object | string) => {
  fs.mkdirSync(machineDir(), { recursive: true });
  fs.writeFileSync(
    machineFile(entry),
    typeof content === "string" ? content : JSON.stringify(content),
  );
};
/** What `agent-state.json` has. */
const kept = () =>
  JSON.parse(fs.readFileSync(machineFile("agentState"), "utf8")) as unknown;

/** The store this computer has, or why it has none. */
const here = vi.hoisted(() => ({
  store: (): Promise<unknown> => Promise.reject(new Error("no store yet")),
}));
vi.mock(import("./settings-store"), async (importOriginal) => ({
  ...(await importOriginal()),
  settingsStore: () => here.store() as Promise<SyncedStore>,
}));

const opened: SyncedStore[] = [];
/** Opens the store over the files as they are, as a launch does. */
async function openStore(device: DeviceId = DEVICE_A) {
  const store = await openSyncedStore({
    device,
    devicesDir: path.join(dir.path, "devices"),
    domain: "settings",
    watch: false,
  });
  opened.push(store);
  here.store = () => Promise.resolve(store);
  return store;
}

/** What the store has of a computer's own model, and as of when. */
function stored(store: SyncedStore, device: DeviceId = DEVICE_A) {
  const key = modelPickKey(KIND, device);
  return { at: store.changedAt(key), pick: modelPickIn(store, key) };
}

/** A launch of the workspace as `deviceId`, up to when it runs. */
const launch = (deviceId: DeviceId = DEVICE_A) =>
  loadModelPicks({
    deviceId,
    userDataDir: dir.path,
    workspaceMachineDir: machineDir(),
  });

const inUse = () => modelPicks().inUse(KIND);

/** Settles once a retry under way has written all it will: `settle` runs one at a time. */
const retried = () => modelPicks().settle();

beforeEach(async () => {
  await openStore();
});
afterEach(() => {
  vi.useRealTimers();
  modelPicks().stop();
  for (const store of opened.splice(0)) {
    store.close();
  }
});

/** The action log's line for a change of the default model. */
function logged(model: string, by?: "app", name = DEFAULT_MODEL_SETTING) {
  const log = new ActionLog(actionsDir(machineDir()), { now: () => PICKED_AT });
  log.record({
    ...(by && { by }),
    kind: "setting",
    name,
    value: modelWords(model),
  });
  log.close();
}

describe("the default model as an earlier build kept it", () => {
  it.each([
    {
      from: "own",
      line: () => logged(GPT),
      pick: { by: "person", choice: CHOICE, model: GPT },
      whose: "the person's, as of the log's line",
      when: new Date(PICKED_AT),
    },
    {
      from: "app",
      line: () => logged(GPT, "app"),
      pick: "unset",
      whose: "the app's, which only this computer keeps",
      when: undefined,
    },
    {
      from: "own",
      line: () => undefined,
      pick: { by: "unknown", choice: CHOICE, model: GPT },
      whose: "nobody's to say where the log has no line",
      when: EPOCH,
    },
    {
      from: "own",
      line: () => logged(OPUS),
      pick: { by: "unknown", choice: CHOICE, model: GPT },
      whose: "nobody's to say where the log's line is of another model",
      when: EPOCH,
    },
  ])("is $whose", async ({ from, line, pick, when }) => {
    write("preferences", { defaultModelChoice: CHOICE, defaultModelURI: GPT });
    const before = fs.readFileSync(machineFile("preferences"), "utf8");
    line();

    const picks = await launch();
    // Before the store is open.
    expect(inUse()).toEqual({ choice: CHOICE, from, model: GPT });
    await picks.settle();
    expect(inUse()).toEqual({ choice: CHOICE, from, model: GPT });
    expect(stored(await openStore())).toEqual({ at: when, pick });
    expect(fs.readFileSync(machineFile("preferences"), "utf8")).toBe(before);
  });

  it("goes on standing in for Instrument's until a plan starts", async () => {
    write("preferences", {
      defaultModelStandsInFor: AUTO,
      defaultModelURI: GPT,
    });
    await (await launch()).settle();
    expect(inUse()).toMatchObject({ from: "standIn", model: GPT });
    expect(kept()).toMatchObject({
      chatModel: { standIn: { insteadOf: AUTO, until: "plan", use: GPT } },
    });
    expect(stored(await openStore())).toEqual({
      at: EPOCH,
      pick: { by: "unknown", model: AUTO },
    });
  });

  it("is taken once, none included, whatever an earlier build changes it to since", async () => {
    write("preferences", { theme: "dark" });
    await (await launch()).settle();
    expect(kept()).toEqual({ chatModel: {}, imageModel: {}, videoModel: {} });

    write("preferences", { defaultModelURI: GPT });
    await (await launch()).settle();
    expect(inUse()).toBeUndefined();
  });

  it("is kept as it was but not used where this build doesn't know its kind of connection", async () => {
    const model = "someone/new?provider=from-a-newer-build&providerConfigId=x";
    write("preferences", { defaultModelURI: model });
    const picks = await launch();
    await picks.settle();
    expect(inUse()).toBeUndefined();
    expect(stored(await openStore()).pick).toEqual({ by: "unknown", model });
  });

  it("is unknown rather than none while its file can't be read, and taken once it can", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reports = spyOnReports();
    write("preferences", '{"defaultModelURI":');
    const picks = await launch();
    await picks.settle();
    expect(picks.isRead(KIND)).toBe(false);
    expect(reports).toHaveBeenCalledTimes(1);
    expect(kept()).not.toHaveProperty("chatModel");

    write("preferences", { defaultModelURI: GPT });
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(inUse()?.model).toBe(GPT));
    await retried();
  });

  it("is used, and kept as nobody's yet, while the log can't say whose it is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reports = spyOnReports();
    write("preferences", { defaultModelURI: AUTO });
    logged(AUTO, "app");
    // A folder in the place of the log's day, which no read of it gets past.
    const [day = ""] = fs.readdirSync(actionsDir(machineDir()));
    const file = path.join(actionsDir(machineDir()), day);
    const away = path.join(dir.path, "day");
    fs.renameSync(file, away);
    fs.mkdirSync(file);

    const picks = await launch();
    await picks.settle();
    expect(inUse()?.model).toBe(AUTO);
    expect(picks.isRead(KIND)).toBe(false);
    expect(reports).toHaveBeenCalledTimes(1);
    expect(kept()).not.toHaveProperty("chatModel");

    fs.rmdirSync(file);
    fs.renameSync(away, file);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() =>
      expect(kept()).toMatchObject({ chatModel: { app: { model: AUTO } } }),
    );
    await retried();
    expect(inUse()?.from).toBe("app");
    expect(stored(await openStore()).pick).toBe("unset");
  });
});

describe("the models an earlier build kept, once `agent-state.json` is set aside as damaged", () => {
  /** The next launch after a power cut left the file not JSON. */
  const launchAfterDamage = async () => {
    write("agentState", '{"chatModel":');
    await setAsideDamagedRecord(machineFile("agentState"));
    await openStore();
    await (await launch()).settle();
  };

  it("are not brought back where the app has changed them since", async () => {
    write("preferences", { defaultModelURI: AUTO });
    write("imageModel", { imageModelURI: OPUS });
    logged(AUTO, "app");
    logged(OPUS, "app", IMAGE_MODEL_SETTING);
    const picks = await launch();
    await picks.settle();
    await picks.change(KIND, () => ({ app: { model: GPT } }));
    logged(GPT, "app");
    // As its connection is removed, which the log keeps no line of.
    await picks.forget("image-model", AIGatewayModelURI.Schema.parse(OPUS));

    await launchAfterDamage();
    expect(inUse()).toBeUndefined();
    expect(modelPicks().inUse("image-model")).toBeUndefined();
    expect(stored(await openStore()).pick).toBe("unset");
  });

  it.each([
    {
      line: () => logged(GPT),
      now: { from: "standIn", model: GPT },
      what: "go on standing in for Instrument's, where the log's newest line is of that",
    },
    {
      line: () => undefined,
      now: { from: "standIn", model: GPT },
      what: "go on standing in for Instrument's, where the log has no line, as with no history kept",
    },
    {
      line: () => logged(OPUS, "app"),
      now: { from: "own", model: AUTO },
      what: "stand in for Instrument's no more, where the log's newest line is of another",
    },
  ])("$what", async ({ line, now }) => {
    write("preferences", {
      defaultModelStandsInFor: AUTO,
      defaultModelURI: GPT,
    });
    line();
    await (await launch()).settle();

    await launchAfterDamage();
    expect(inUse()).toMatchObject(now);
  });
});

describe("the image and video models as an earlier build kept them", () => {
  it.each([
    {
      field: "imageModelURI",
      file: "imageModel",
      kind: "image-model",
      name: IMAGE_MODEL_SETTING,
    },
    {
      field: "videoModelURI",
      file: "videoModel",
      kind: "video-model",
      name: VIDEO_MODEL_SETTING,
    },
  ] as const)(
    "$name is the person's, in the store under this computer's id",
    async ({ field, file, kind, name }) => {
      const model = "google/omni?provider=google&providerConfigId=key";
      write(file, { [field]: model });
      logged(model, undefined, name);
      // A later change of another kind says nothing of this one.
      logged(GPT, "app");

      await (await launch()).settle();
      expect(modelPicks().inUse(kind)).toMatchObject({ from: "own", model });
      expect(inUse()).toBeUndefined();
      const store = await openStore();
      const key = modelPickKey(kind, DEVICE_A);
      expect({
        at: store.changedAt(key),
        pick: modelPickIn(store, key),
      }).toEqual({ at: new Date(PICKED_AT), pick: { by: "person", model } });
    },
  );
});

describe("a model somebody chose", () => {
  it("is in the store and used at the next launch before the store is open", async () => {
    await launch();
    await modelPicks().pick(KIND, { by: "person", model: GPT });
    const store = await openStore();
    expect(stored(store).pick).toEqual({ by: "person", model: GPT });

    here.store = () => Promise.reject(new Error("the store cannot open"));
    await launch();
    expect(inUse()).toMatchObject({ from: "own", model: GPT });
  });

  it("is not made where the store does not have it", async () => {
    write("agentState", { chatModel: { app: { model: AUTO } } });
    here.store = () => Promise.reject(new Error("the store cannot open"));
    await launch();
    await expect(
      modelPicks().pick(KIND, { by: "person", model: GPT }),
    ).rejects.toThrow("cannot open");
    expect(inUse()).toMatchObject({ from: "app", model: AUTO });
    expect(kept()).toEqual({ chatModel: { app: { model: AUTO } } });
  });

  it("is the store's where a crash came before this computer kept it", async () => {
    write("agentState", {
      chatModel: {
        own: { at: PICKED_AT, by: "person", model: OPUS },
        standIn: { insteadOf: OPUS, use: AUTO },
      },
    });
    await saveModelPick(await openStore(), modelPickKey(KIND, DEVICE_A), {
      by: "person",
      model: GPT,
    });
    await (await launch()).settle();
    expect(inUse()).toMatchObject({ from: "own", model: GPT });
    expect(kept()).toMatchObject({ chatModel: { own: { model: GPT } } });
  });

  it("is used while `agent-state.json` can't be read, which is never written over", async () => {
    const reports = spyOnReports();
    write("agentState", '{"chatModel":');
    const picks = await launch();
    await picks.pick(KIND, { by: "person", model: GPT });
    expect(inUse()?.model).toBe(GPT);

    await openStore();
    const again = await launch();
    expect(again.isRead(KIND)).toBe(false);
    await again.settle();
    expect(inUse()).toMatchObject({ from: "own", model: GPT });
    expect(again.isRead(KIND)).toBe(false);
    // Going along with it, as every message from a new chat does.
    expect(await again.pick(KIND, { by: "person", model: GPT })).toBe(false);
    expect(reports).toHaveBeenCalled();
    expect(fs.readFileSync(machineFile("agentState"), "utf8")).toBe(
      '{"chatModel":',
    );
  });

  it("leaves a stand-in where `agent-state.json` could not be read for a moment at launch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    spyOnReports();
    const own = { at: PICKED_AT, by: "person" as const, model: AUTO };
    const standIn = { insteadOf: AUTO, until: "plan", use: GPT };
    const store = await openStore();
    await saveModelPick(
      store,
      modelPickKey(KIND, DEVICE_A),
      { by: own.by, model: own.model },
      { at: own.at },
    );
    write("agentState", '{"chatModel":');
    const picks = await launch();
    here.store = () => {
      write("agentState", { chatModel: { own, standIn } });
      return Promise.resolve(store);
    };
    await picks.settle();
    expect(inUse()).toMatchObject({ from: "own", model: AUTO });
    expect(kept()).toEqual({ chatModel: { own, standIn } });

    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() =>
      expect(inUse()).toMatchObject({ from: "standIn", model: GPT }),
    );
    await retried();
    expect(kept()).toMatchObject({ chatModel: { own, standIn } });
  });

  it("is written again, as of when it was chosen, once this computer has another device id", async () => {
    write("agentState", {
      chatModel: { own: { at: PICKED_AT, by: "person", model: GPT } },
    });
    await openStore(DEVICE_B);
    await (await launch(DEVICE_B)).settle();
    expect(stored(await openStore(DEVICE_B), DEVICE_B)).toEqual({
      at: new Date(PICKED_AT),
      pick: { by: "person", model: GPT },
    });
  });

  it("is not made under a stand-in where `agent-state.json` can't say the stand-in is gone", async () => {
    // The store has the pick as it is, so it has nothing new to say.
    const own = { at: PICKED_AT, by: "person", model: AUTO };
    write("agentState", {
      chatModel: { own, standIn: { insteadOf: AUTO, use: GPT } },
    });
    const picks = await launch();
    await picks.settle();
    write("agentState", '{"chatModel":');
    await expect(
      picks.pick(KIND, { by: "person", model: AUTO }),
    ).rejects.toThrow("unreadable");
    expect(inUse()).toMatchObject({ from: "standIn", model: GPT });
  });

  it("is written to `agent-state.json` a minute after a write there failed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    spyOnReports();
    const picks = await launch();
    await picks.settle();
    write("agentState", '{"chatModel":');
    await picks.pick(KIND, { by: "person", model: GPT });

    write("agentState", {});
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() =>
      expect(kept()).toMatchObject({ chatModel: { own: { model: GPT } } }),
    );
    await retried();
  });

  it("goes to the store only as the device this computer keeps", async () => {
    fs.writeFileSync(
      path.join(dir.path, MACHINE_STATE_FILE_NAME),
      JSON.stringify({ deviceId: DEVICE_A }),
    );
    write("agentState", {
      chatModel: { own: { at: PICKED_AT, by: "person", model: OPUS } },
    });
    // As a second process over one workspace writes, for its launch only.
    await openStore(DEVICE_B);
    const picks = await launch(DEVICE_B);
    await picks.settle();
    await picks.pick(KIND, { by: "person", model: GPT });
    expect(inUse()?.model).toBe(GPT);
    expect(fs.existsSync(path.join(dir.path, "devices"))).toBe(false);

    await openStore();
    await (await launch()).settle();
    expect(stored(await openStore()).pick).toEqual({
      by: "person",
      model: GPT,
    });
  });

  it("keeps what a newer build has beside it", async () => {
    write("agentState", {
      chatModel: { app: { model: AUTO }, fromANewerBuild: 1 },
      suggestNextMessage: false,
    });
    await launch();
    await modelPicks().pick(KIND, { by: "person", model: GPT });
    expect(kept()).toMatchObject({
      chatModel: { fromANewerBuild: 1, own: { model: GPT } },
      suggestNextMessage: false,
    });
    expect(kept()).not.toHaveProperty("chatModel.app");
  });

  it("is the last of two picked at once, and each is said", async () => {
    await launch();
    const said = vi.fn();
    const stop = publisher.subscribe("defaultModel.changed", said);
    await Promise.all([
      modelPicks().pick(KIND, { by: "person", model: GPT }),
      modelPicks().pick(KIND, { by: "person", model: OPUS }),
    ]);
    stop();
    expect(inUse()?.model).toBe(OPUS);
    expect(said).toHaveBeenCalledTimes(2);
  });

  it("stands over one a sign-in asked for in place of the model before it", async () => {
    await launch();
    const [picked, signedIn] = await Promise.all([
      modelPicks().pick(KIND, { by: "person", model: GPT }),
      modelPicks().pick(
        KIND,
        { by: "sign-in", model: OPUS },
        { instead: { model: undefined } },
      ),
    ]);
    expect({ picked, signedIn }).toEqual({ picked: true, signedIn: false });
    expect(inUse()?.model).toBe(GPT);
  });

  it("stays the app's where the person picks the one in use, with what they chose for it", async () => {
    write("agentState", { chatModel: { app: { model: GPT } } });
    await launch();
    expect(
      await modelPicks().pick(KIND, {
        by: "person",
        choice: CHOICE,
        model: GPT,
      }),
    ).toBe(false);
    expect(inUse()).toEqual({ choice: CHOICE, from: "app", model: GPT });
    expect(stored(await openStore()).pick).toBe("unset");
  });
});
