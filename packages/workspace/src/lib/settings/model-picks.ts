import {
  AIGatewayModelURI,
  type ModelChoice,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway/schemas";
import {
  DEFAULT_MODEL_SETTING,
  IMAGE_MODEL_SETTING,
  VIDEO_MODEL_SETTING,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import ms from "ms";
import path from "node:path";
import { isEqual } from "radashi";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { newestActionIn } from "../actions/log";
import { type LoggedAction } from "../actions/schema";
import { modelWords } from "../actions/model-words";
import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { deviceHeldIn } from "../launch/launch-device-id";
import { type DeviceId, DeviceIdSchema } from "../records/device-id";
import { report } from "../reporter";
import { hasUnreadableCopy } from "../unreadable-copies";
import { withUnknownFieldsOf } from "../synced-store/synced-record";
import { type SyncedStore } from "../synced-store/synced-store";
import {
  type ModelKind,
  type ModelPick,
  modelPickIn,
  modelPickKey,
  ModelPickSchema,
  modelPicksPrefix,
  saveModelPick,
  settingsStore,
} from "./settings-store";

/**
 * What each kind is kept and said under: the event a change of the one in use
 * is published as, its field in the machine folder's `agent-state.json`, the
 * name the action log keeps a change of it under, and the file and field
 * builds before `agent-state.json` had it kept it in.
 */
const KINDS = {
  "chat-model": {
    changed: "defaultModel.changed",
    field: "chatModel",
    name: DEFAULT_MODEL_SETTING,
    old: { entry: "preferences", field: "defaultModelURI" },
  },
  "image-model": {
    changed: "imageModel.changed",
    field: "imageModel",
    name: IMAGE_MODEL_SETTING,
    old: { entry: "imageModel", field: "imageModelURI" },
  },
  "video-model": {
    changed: "videoModel.changed",
    field: "videoModel",
    name: VIDEO_MODEL_SETTING,
    old: { entry: "videoModel", field: "videoModelURI" },
  },
} as const satisfies Record<ModelKind, object>;

/** How long after a try at the store or a file here failed the next one is. */
const RETRY_MS = ms("1 minute");

const ModelSchema = z.object({
  choice: ModelChoiceSchema.optional().catch(undefined),
  /** The model's whole URI, as it was picked. */
  model: z.string().min(1),
});

/** A model followed from another computer, as it runs here, and when it was picked there, in ms. */
const FollowedSchema = ModelSchema.extend({
  at: z.number(),
  model: AIGatewayModelURI.Schema,
});
export type FollowedModel = z.output<typeof FollowedSchema>;

/** What `agent-state.json` has of one kind of model. */
const KeptSchema = z.object({
  /** The one the app chose here. */
  app: ModelSchema.optional().catch(undefined),
  /** The one followed last from another computer, while none of the two here is. */
  followed: FollowedSchema.optional().catch(undefined),
  /** The one somebody chose here, as the store has it, and when, in ms. */
  own: ModelPickSchema.extend({ at: z.number() }).optional().catch(undefined),
  /**
   * One used in place of those above, which are left as they are: `until`
   * a plan starts, or until the person picks one.
   */
  standIn: z
    .object({
      choice: ModelChoiceSchema.optional().catch(undefined),
      insteadOf: z.string().min(1),
      until: z.literal("plan").optional().catch(undefined),
      use: z.string().min(1),
    })
    .optional()
    .catch(undefined),
});
type KeptModel = z.output<typeof KeptSchema>;

/** A model in use, and which of `KeptModel`'s it is. */
interface ModelInUse {
  choice: ModelChoice | undefined;
  from: keyof KeptModel;
  model: AIGatewayModelURI.Type;
}

/** A model somebody picked on another of the workspace's computers, and when. */
interface PickElsewhere {
  at: Date;
  device: DeviceId;
  pick: ModelPick;
}

/** The workspace the models are of, and where this computer keeps its own of it. */
interface Place {
  deviceId: DeviceId;
  userDataDir: string;
  workspaceMachineDir: string;
}

/**
 * The models this computer uses, one of each kind: a stand-in where there is
 * one, else the one somebody chose here, else the one the app chose here,
 * else the one it follows from another computer.
 *
 * What somebody chose is in the workspace's `settings` store, under this
 * computer's device id, and kept in `agent-state.json` too, which answers
 * before the store opens and is written to the store again under a new
 * device id. Of the two, the newer stands, so a crash or a failed write
 * between them is put right by the next `settle`. What the app chose, what is
 * followed and a stand-in are in `agent-state.json` alone.
 *
 * A kind `agent-state.json` has no field of is taken once from the file
 * builds before it kept the model in (`takenFrom`), which stays as it is.
 * While a file here cannot be read, what it has is unknown (`isRead`) rather
 * than none, and it is reported, tried again and never written over. Until it
 * is read, or a model is picked, the one the store has is used, or the old
 * file's where only the action log cannot be read.
 *
 * What was picked on the workspace's other computers is only read here
 * (`pickedElsewhere`), for `followedModel` to start a computer with none of
 * its own on. The one it comes to is kept (`follow`).
 *
 * Changes run one at a time, in the order they were asked for.
 */
class ModelPicks {
  /** Whether every other computer's picks were read here since the store opened, which then hears of each change to them. */
  #isElsewhereRead = false;
  #isStopped = false;
  /** Each kind as it is used, one of `#unread` with what the store or the old file has alone. */
  readonly #kept = new Map<ModelKind, KeptModel>();
  readonly #place: Place;
  #queue: Promise<unknown> = Promise.resolve();
  /** What a kind had before the last pick of one, for `standIn`. */
  readonly #replaced = new Map<ModelKind, KeptModel>();
  /** The last failure reported, so one that stands is said once. */
  #reported: string | undefined;
  /** The store, once it is open, as the picks made elsewhere are read from it. */
  #store: { stop: () => void; synced: SyncedStore } | undefined;
  #timer: NodeJS.Timeout | undefined;
  /** The kinds whose files here were not read yet. */
  readonly #unread = new Set(kinds());
  /** The kinds `agent-state.json` does not have as they are here. */
  readonly #unwritten = new Set<ModelKind>();

  constructor(place: Place) {
    this.#place = place;
  }

  /**
   * Changes what only this computer keeps of a kind, failing with nothing
   * changed where it is not saved. `change` answers what it is to be, or
   * nothing to leave it. Answers whether it changed.
   */
  async change(
    kind: ModelKind,
    change: (kept: KeptModel) => KeptModel | undefined,
  ): Promise<boolean> {
    return this.#inTurn(async () => {
      const next = change(this.#readOf(kind));
      if (!next) {
        return false;
      }
      await this.#write(kind, next);
      this.#set(kind, next);
      return true;
    });
  }

  /**
   * Leaves a kind with no model, failing with nothing changed where that is
   * not saved. Only while the model in use is still `model`. Answers whether
   * it was.
   */
  async forget(
    kind: ModelKind,
    model: AIGatewayModelURI.Type,
  ): Promise<boolean> {
    return this.#inTurn(async () => {
      if (this.inUse(kind)?.model !== model) {
        return false;
      }
      if (this.#kept.get(kind)?.own) {
        await this.#choose(kind, undefined, {});
      } else {
        await this.#write(kind, {});
        this.#set(kind, {});
      }
      return true;
    });
  }

  /**
   * Keeps a model followed from another computer as the one in use, while
   * none of this computer's own is and no later pick is followed. Never
   * fails: a file here that can't be written gets it from `settle`.
   */
  async follow(kind: ModelKind, followed: FollowedModel): Promise<void> {
    await this.#inTurn(async () => {
      const from = this.inUse(kind)?.from;
      const last = this.followed(kind);
      if (
        this.isRead(kind) &&
        (from === undefined || from === "followed") &&
        (!last || last.at < followed.at)
      ) {
        await this.#useThenWrite(kind, { ...this.#kept.get(kind), followed });
      }
    });
  }

  /** The model followed last from another computer, in use or under a stand-in. */
  followed(kind: ModelKind): FollowedModel | undefined {
    return this.#kept.get(kind)?.followed;
  }

  isRead(kind: ModelKind): boolean {
    return !this.#unread.has(kind);
  }

  inUse(kind: ModelKind): ModelInUse | undefined {
    return modelInUse(this.#kept.get(kind) ?? {});
  }

  /** Reads the files of this computer, for the answer until `settle`, whose the failures are to report. */
  async load(): Promise<void> {
    await this.#read().catch(() => undefined);
  }

  /**
   * Makes a model the one somebody chose here, in the store and then in
   * `agent-state.json`, failing with nothing changed where the store does
   * not have it, or where it had it already and the file can't be written.
   * It takes the place of a stand-in, of what the app chose and of one
   * followed. The model already in use stays whoever's it is, with the choice
   * made for it, but for one followed, which becomes this computer's own.
   * With `instead`, only while the model in use is still that one. Answers
   * whether this computer has another model of its own.
   */
  async pick(
    kind: ModelKind,
    pick: ModelPick,
    { instead }: { instead?: { model: string | undefined } } = {},
  ): Promise<boolean> {
    return this.#inTurn(async () => {
      const now = this.inUse(kind);
      if (instead && now?.model !== instead.model) {
        return false;
      }
      if (now?.model === pick.model && now.from !== "followed") {
        await this.#rechoose(kind, now.from, pick.choice);
        return false;
      }
      const replaced = this.#kept.get(kind);
      await this.#choose(kind, pick, {});
      if (replaced) {
        this.#replaced.set(kind, replaced);
      }
      return true;
    });
  }

  /**
   * What a person, or a sign-in they made, picked on the workspace's other
   * computers, the newest first: as much of it as is read here, and none
   * until the store is open.
   */
  pickedElsewhere(kind: ModelKind): PickElsewhere[] {
    const store = this.#store?.synced;
    const prefix = modelPicksPrefix(kind);
    return [...(store?.entries(prefix).keys() ?? [])]
      .flatMap((key) => {
        const device = DeviceIdSchema.safeParse(key.slice(prefix.length));
        const at = store?.changedAt(key);
        const pick = store && modelPickIn(store, key);
        return device.success &&
          device.data !== this.#place.deviceId &&
          at &&
          typeof pick === "object" &&
          pick.by !== "unknown"
          ? [{ at, device: device.data, pick }]
          : [];
      })
      .toSorted((a, b) => b.at.getTime() - a.at.getTime());
  }

  /**
   * Settles once every other computer's picks are read here, or the wait
   * for them (`SyncedStore.caughtUp`) is over. A store that can't be opened
   * is `settle`'s to report.
   */
  async readElsewhere(): Promise<void> {
    if (this.#isElsewhereRead) {
      return;
    }
    try {
      await (await this.#openStore()).caughtUp();
      this.#isElsewhereRead = true;
    } catch {
      // What is here by now is what there is to go on.
    }
  }

  /**
   * Takes what is still in the old files, brings the store and
   * `agent-state.json` together, and tries again after a while where one of
   * them fails.
   */
  async settle(): Promise<void> {
    try {
      await this.#inTurn(async () => {
        await eachOf([
          () => this.#read(),
          () => this.#bringTogether(),
          async () => {
            await this.#openStore();
          },
        ]);
      });
    } catch (error) {
      this.#report(error);
      this.#settleLater();
    }
  }

  /**
   * Puts a model in use until a plan starts, in place of `insteadOf`. Where
   * that model was itself picked just before, as a window saves a pick before
   * the note it was made from does, what the pick replaced is put back under
   * the stand-in. Answers whether another model is in use.
   */
  async standIn(
    kind: ModelKind,
    standIn: { choice?: ModelChoice; insteadOf: string; use: string },
  ): Promise<boolean> {
    return this.#inTurn(async () => {
      const now = this.inUse(kind);
      if (now?.from === "standIn" && now.model === standIn.use) {
        await this.#rechoose(kind, now.from, standIn.choice);
        return false;
      }
      const next = { ...standIn, until: "plan" as const };
      const kept = this.#readOf(kind);
      const replaced = this.#replaced.get(kind);
      if (kept.own?.model !== standIn.use) {
        await this.#write(kind, { ...kept, standIn: next });
        this.#set(kind, { ...kept, standIn: next });
      } else if (
        replaced &&
        (modelInUse(replaced)?.model ?? standIn.insteadOf) === standIn.insteadOf
      ) {
        await this.#choose(kind, replaced.own, {
          app: replaced.app,
          followed: replaced.followed,
          standIn: next,
        });
      } else {
        await this.#choose(
          kind,
          { by: "unknown", model: standIn.insteadOf },
          { standIn: next },
        );
      }
      return now?.model !== standIn.use;
    });
  }

  stop(): void {
    this.#isStopped = true;
    clearTimeout(this.#timer);
    this.#store?.stop();
  }

  /**
   * Makes the store and `agent-state.json` say the same of what somebody
   * chose here, and gives `agent-state.json` what it does not have yet.
   */
  async #bringTogether(): Promise<void> {
    await eachOf([
      async () => {
        if (this.#isThisLaunchOnly()) {
          return;
        }
        const store = await settingsStore();
        await eachOf(
          kinds().map((kind) => () => this.#bringKindTogether(store, kind)),
        );
      },
      ...kinds().map((kind) => async () => {
        const kept = this.#kept.get(kind);
        if (kept && this.#unwritten.has(kind)) {
          await this.#write(kind, kept);
        }
      }),
    ]);
  }

  /** The newer of the two stands: the store's, or the one kept here, written there as of when it was chosen. Of a kind not read, the store's is used and nothing is written. */
  async #bringKindTogether(store: SyncedStore, kind: ModelKind) {
    const key = modelPickKey(kind, this.#place.deviceId);
    const kept = this.#kept.get(kind);
    const at = store.changedAt(key)?.getTime();
    if (this.#unread.has(kind)) {
      const stored = modelPickIn(store, key);
      if (typeof stored === "object" && at !== undefined) {
        this.#use(kind, { own: { ...stored, at } });
      }
      return;
    }
    const own = kept?.own;
    if (own && (at === undefined || at < own.at)) {
      await saveModelPick(store, key, pickOf(own), { at: own.at });
      return;
    }
    if (at === undefined || at === own?.at) {
      return;
    }
    const stored = modelPickIn(store, key);
    if (stored === "unreadable" || (stored === "unset" && !own)) {
      return;
    }
    this.#unwritten.add(kind);
    this.#set(kind, stored === "unset" ? {} : { own: { ...stored, at } });
  }

  /** Makes `pick`, or none, what somebody chose here, with `rest` beside it. */
  async #choose(
    kind: ModelKind,
    pick: ModelPick | undefined,
    rest: Omit<KeptModel, "own">,
  ): Promise<void> {
    if (this.#isThisLaunchOnly()) {
      const next = {
        ...rest,
        ...(pick && { own: { ...pickOf(pick), at: Date.now() } }),
      };
      await this.#write(kind, next);
      this.#set(kind, next);
      return;
    }
    const store = await settingsStore();
    const key = modelPickKey(kind, this.#place.deviceId);
    const before = store.changedAt(key)?.getTime();
    if (pick) {
      await saveModelPick(store, key, pickOf(pick));
    } else {
      await store.apply([{ key, t: "del" }]);
    }
    const at = store.changedAt(key)?.getTime();
    const next = {
      ...rest,
      ...(pick && at !== undefined && { own: { ...pickOf(pick), at } }),
    };
    if (at === before) {
      // The store had it so already, so only the file can say that what was
      // in its place is gone.
      await this.#write(kind, next);
      this.#set(kind, next);
      return;
    }
    // It is saved, since the store has it as the newer.
    await this.#useThenWrite(kind, next);
  }

  #file(entry: keyof typeof WORKSPACE_MACHINE_ENTRIES): string {
    return path.join(
      this.#place.workspaceMachineDir,
      WORKSPACE_MACHINE_ENTRIES[entry],
    );
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#queue.then(work);
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  /**
   * Whether this process writes the workspace as a device of this launch
   * alone (`chooseLaunchDeviceId`), under which nothing is kept in the store.
   */
  #isThisLaunchOnly(): boolean {
    const { deviceId } = deviceHeldIn(this.#place.userDataDir).read();
    return deviceId !== undefined && deviceId !== this.#place.deviceId;
  }

  /** Opens the store, and hears from then on what is picked elsewhere. */
  async #openStore(): Promise<SyncedStore> {
    const synced = await settingsStore();
    if (synced !== this.#store?.synced && !this.#isStopped) {
      this.#store?.stop();
      this.#isElsewhereRead = false;
      this.#store = {
        stop: synced.subscribe((keys) => {
          this.#sayPickedElsewhere(keys);
        }),
        synced,
      };
      this.#sayPickedElsewhere(new Set(synced.entries().keys()));
    }
    return synced;
  }

  /** Reads the kinds not read yet, each on its own, then fails where one could not be. */
  async #read(): Promise<void> {
    if (this.#unread.size === 0) {
      return;
    }
    const state = await recordIn(this.#file("agentState"));
    await eachOf(
      [...this.#unread].map((kind) => async () => {
        const field = state[KINDS[kind].field];
        if (field === undefined) {
          const taken = await this.#takenFrom(kind);
          this.#unwritten.add(kind);
          this.#set(kind, taken);
        } else {
          this.#set(kind, KeptSchema.parse(field));
        }
      }),
    );
  }

  #readOf(kind: ModelKind): KeptModel {
    const kept = this.#kept.get(kind);
    if (!kept || this.#unread.has(kind)) {
      throw new Error("The models of this computer are not read");
    }
    return kept;
  }

  /** Keeps what was chosen for the model in use, whoever's it is. */
  async #rechoose(
    kind: ModelKind,
    from: keyof KeptModel,
    choice: ModelChoice | undefined,
  ): Promise<void> {
    const kept = this.#kept.get(kind) ?? {};
    const { own, ...rest } = kept;
    if (isEqual(kept[from]?.choice, choice)) {
      return;
    }
    if (from === "own" && own) {
      await this.#choose(kind, { ...own, choice }, rest);
      return;
    }
    const next = { ...kept, [from]: { ...kept[from], choice } };
    await this.#write(kind, next);
    this.#set(kind, next);
  }

  #report(error: unknown): void {
    const said = String(error);
    if (said !== this.#reported) {
      this.#reported = said;
      report(error, { area: "settings" });
    }
  }

  /** Says a kind changed where one of `keys` is another computer's pick of it and this one has none of its own in use. */
  #sayPickedElsewhere(keys: ReadonlySet<string>): void {
    for (const kind of kinds()) {
      const own = modelPickKey(kind, this.#place.deviceId);
      const from = this.inUse(kind)?.from;
      if (
        (from === undefined || from === "followed") &&
        [...keys].some(
          (key) => key !== own && key.startsWith(modelPicksPrefix(kind)),
        )
      ) {
        publisher.publish(KINDS[kind].changed, null);
      }
    }
  }

  #settleLater(): void {
    clearTimeout(this.#timer);
    if (!this.#isStopped) {
      this.#timer = setTimeout(() => void this.settle(), RETRY_MS).unref();
    }
  }

  /** Has it in memory as what this computer keeps, or is to keep, of a kind. */
  #set(kind: ModelKind, kept: KeptModel): void {
    this.#unread.delete(kind);
    this.#use(kind, kept);
  }

  /** Uses it, and says so where another model is in use. */
  #use(kind: ModelKind, kept: KeptModel): void {
    const before = this.inUse(kind);
    this.#kept.set(kind, kept);
    this.#replaced.delete(kind);
    if (!this.#isStopped && !isEqual(this.inUse(kind), before)) {
      publisher.publish(KINDS[kind].changed, null);
    }
  }

  /** Uses it whether or not the file here can be written, which then gets it from `settle`. */
  async #useThenWrite(kind: ModelKind, kept: KeptModel): Promise<void> {
    this.#unwritten.add(kind);
    this.#set(kind, kept);
    await this.#write(kind, kept).catch((error: unknown) => {
      this.#report(error);
      this.#settleLater();
    });
  }

  /**
   * The model of a kind as builds before `agent-state.json` had it kept it,
   * told apart by the action log's newest change of it: the app's, the
   * person's as of then, or, where the log has no such line, nobody can say
   * whose, dated at the epoch. Fails where the log cannot be read, with the
   * model used and the kind not read. A chat model that stood in for another
   * stands in for it still.
   *
   * Where `agent-state.json` was set aside as damaged
   * (`setAsideDamagedRecords`), the kind was taken before and may have changed
   * since. A chat model is then taken again only where the log's newest change
   * is to it, and an image or video model, which the app clears with no line,
   * never is. The store has what somebody chose since, but not that a model
   * stood in for it, so a stand-in is taken again too where the log has no
   * change at all, as for a person who keeps no history.
   */
  async #takenFrom(kind: ModelKind): Promise<KeptModel> {
    const { name, old: from } = KINDS[kind];
    const old = await recordIn(this.#file(from.entry));
    const model = textIn(old, from.field);
    if (model === undefined) {
      return {};
    }
    const isTakenBefore = hasUnreadableCopy(this.#file("agentState"));
    if (isTakenBefore && kind !== "chat-model") {
      return {};
    }
    const choice = ModelChoiceSchema.safeParse(old.defaultModelChoice).data;
    const insteadOf = textIn(old, "defaultModelStandsInFor");
    const nobodys: KeptModel =
      insteadOf === undefined
        ? { own: { at: 0, by: "unknown", choice, model } }
        : {
            own: { at: 0, by: "unknown", model: insteadOf },
            standIn: { choice, insteadOf, until: "plan", use: model },
          };
    if (insteadOf !== undefined && !isTakenBefore) {
      return nobodys;
    }
    let change: LoggedAction | undefined;
    try {
      change = await newestActionIn(
        this.#place.workspaceMachineDir,
        (action) => action.kind === "setting" && action.name === name,
      );
    } catch (error) {
      // Whose it is waits for the log, and which one it is does not.
      if (!this.#kept.has(kind)) {
        this.#use(kind, nobodys);
      }
      throw error;
    }
    if (change?.kind !== "setting" || change.value !== modelWords(model)) {
      const mayHaveChanged = insteadOf === undefined || change !== undefined;
      return isTakenBefore && mayHaveChanged ? {} : nobodys;
    }
    if (insteadOf !== undefined) {
      return nobodys;
    }
    return change.by === "app"
      ? { app: { choice, model } }
      : { own: { at: Date.parse(change.at), by: "person", choice, model } };
  }

  async #write(kind: ModelKind, kept: KeptModel): Promise<void> {
    const { field } = KINDS[kind];
    await updateJsonRecord(this.#file("agentState"), (state) => ({
      [field]: withUnknownFieldsOf(state[field], { ...kept }, KeptSchema.shape),
    }));
    this.#unwritten.delete(kind);
  }
}

/** The one of `kept` in use: none whose URI this build cannot read. */
function modelInUse({
  app,
  followed,
  own,
  standIn,
}: KeptModel): ModelInUse | undefined {
  const models = [
    {
      from: "standIn" as const,
      of: standIn && { choice: standIn.choice, model: standIn.use },
    },
    { from: "own" as const, of: own },
    { from: "app" as const, of: app },
    { from: "followed" as const, of: followed },
  ];
  for (const { from, of } of models) {
    const model = AIGatewayModelURI.Schema.safeParse(of?.model);
    if (of && model.success) {
      return { choice: of.choice, from, model: model.data };
    }
  }
  return undefined;
}

function kinds(): ModelKind[] {
  // Object.keys widens the keys of a const object to string.
  return Object.keys(KINDS) as ModelKind[];
}

/** What the store has of a pick, its choice left out where there is none. */
function pickOf({ by, choice, model }: ModelPick): ModelPick {
  return { by, ...(choice && { choice }), model };
}

/** Does each in order, whatever comes of the others, then fails as the first that failed did. */
async function eachOf(works: (() => Promise<void>)[]): Promise<void> {
  const failures: { error: unknown }[] = [];
  for (const work of works) {
    try {
      await work();
    } catch (error) {
      failures.push({ error });
    }
  }
  const [first] = failures;
  if (first) {
    throw first.error;
  }
}

function textIn(record: JsonRecord, field: string): string | undefined {
  const value = record[field];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** A file of the machine folder, empty where it is not there, failing where it cannot be read. */
export async function recordIn(file: string): Promise<JsonRecord> {
  const read = await readJsonRecord(file);
  if (read.kind === "unreadable") {
    throw new Error(`${path.basename(file)} could not be read`, {
      cause: read.cause,
    });
  }
  return read.kind === "read" ? read.record : {};
}

/** The models of the workspace this process runs. */
let running: ModelPicks | undefined;

/**
 * Reads the models this computer uses in the workspace about to run in this
 * process. `settle` then brings the store and this computer's file together,
 * once the workspace runs.
 */
export async function loadModelPicks(place: Place): Promise<ModelPicks> {
  running?.stop();
  const picks = new ModelPicks(place);
  running = picks;
  await picks.load();
  return picks;
}

/** The models this computer uses. Throws where no workspace runs. */
export function modelPicks(): ModelPicks {
  if (!running) {
    throw new Error("No workspace runs here");
  }
  return running;
}
