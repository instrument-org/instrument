import fs from "node:fs";
import path from "node:path";
import ms from "ms";
import { group, isEqual } from "radashi";
import { vi } from "vitest";

import { type ChatId, ChatIdSchema } from "../../../schemas/chat-id";
import { type StoreId } from "../../../schemas/store-id";
import { removeEntrySync } from "../../move-entry";
import { type TurnOutcome } from "../../records/recorded-turns";
import { createRandom, type Random } from "../../records/seeded-random";
import { DEVICE_A, DEVICE_B, messageId } from "../../records/test-records";
import {
  recordsIn,
  ROUND_START_MS,
  seqsIn,
  SimulatedComputer,
} from "./simulated-computer";
import { SimulatedFiles } from "./simulated-files";
import { isKnownTrashRace, type Problem } from "./known-trash-races";

/**
 * One round: two computers share a workspace folder, a seed picks what happens
 * on them and in what order every file operation of it lands, and then all
 * goes quiet and both must have the same chats with everything said in them.
 */

const CHATS = ["2026-12-01-trip-plans-7k3q", "2026-12-02-garden-9x2m"].map(
  (chat) => ChatIdSchema.parse(chat),
);

/** What may go wrong in a round, beside people writing in its chats. */
const TROUBLES = [
  "clocks apart",
  "crashes",
  "evicted files",
  "folder lost",
  "other builds",
  "trash",
] as const;
type Trouble = (typeof TROUBLES)[number];

/** A round this long finds what one of half its steps does not. */
const MOST_STEPS = 30;

/** Enough looks and sends by each computer in turn for everything written to reach the other and come back. */
const TURNS_UNTIL_EVEN = 4;

const STEPS = [
  "die",
  "evict",
  "folder back",
  "folder lost",
  "look",
  "newer build",
  "older build",
  "open",
  "put back",
  "rename",
  "say",
  "send",
  "trash",
  "turn",
] as const;
type Step = (typeof STEPS)[number];

/** A turn an app began, and how it left it. */
interface RoundTurn {
  computer: SimulatedComputer;
  /** How it ended, by its app; none where that never got to write one. */
  how?: TurnOutcome;
  /** Which launch of the app it ran in. */
  launch: number;
  message: StoreId.Message;
  /** Its app ended as it wrote the begin or the end, so either is in its log or not. */
  isUnsure: boolean;
}

export interface RoundResult {
  /** What broke that no known limit explains, each in plain words. */
  broken: string[];
  /** What broke as `known-trash-races.ts` says it may. */
  known: string[];
  /** How many file operations it took. */
  operations: number;
  /** What happened, in order. */
  story: string[];
}

export async function runRound(
  seed: number,
  root: string,
): Promise<RoundResult> {
  const round = new Round(createRandom(seed), root);
  try {
    await round.run();
  } catch (error) {
    round.result.broken.push(
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    round.dispose();
  }
  return { ...round.result, operations: round.operations };
}

class Round {
  readonly result: RoundResult = {
    broken: [],
    known: [],
    operations: 0,
    story: [],
  };
  readonly #chats: ChatId[];
  readonly #computers: SimulatedComputer[];
  readonly #files: SimulatedFiles;
  readonly #folderDir: string;
  /** While the workspace folder is lost, the chats each computer listed as it went. */
  #listedAsLost: ReadonlyMap<SimulatedComputer, readonly ChatId[]> | undefined;
  /** The messages an older build wrote. */
  readonly #fromOlderBuild = new Set<string>();
  /** How often each kind of step comes, in this round. */
  readonly #odds: ReadonlyMap<Step, number>;
  readonly #putBack: () => void;
  readonly #putBackChats = new Set<ChatId>();
  readonly #random: Random;
  /** Where each message was said, and in which launch of the app, whether it took it or not. */
  readonly #saidBy = new Map<
    string,
    { chat: ChatId; computer: SimulatedComputer; launch: number }
  >();
  /** The messages the app said it took, by chat. */
  readonly #said = new Map<ChatId, Set<string>>();
  #seconds = 0;
  /** Chats with a session, so with records to look for. */
  readonly #started = new Set<ChatId>();
  readonly #trashed = new Set<ChatId>();
  readonly #troubles: ReadonlySet<Trouble>;
  /** The turns begun in each chat, oldest first. */
  readonly #turns = new Map<ChatId, RoundTurn[]>();
  #written = 0;

  constructor(random: Random, root: string) {
    this.#random = random;
    this.#troubles = new Set(TROUBLES.filter(() => random.chance(0.6)));
    this.#odds = new Map(STEPS.map((step) => [step, random.int(1, 6)]));
    this.#chats = random.chance(0.6) ? CHATS.slice(0, 1) : CHATS;
    this.#folderDir = path.join(root, "workspace");
    this.#files = new SimulatedFiles(random);
    this.#putBack = this.#files.install();
    this.#computers = [
      { device: DEVICE_A, name: "A" },
      { device: DEVICE_B, name: "B" },
    ].map(({ device, name }) => {
      const ahead = this.#troubles.has("clocks apart")
        ? random.pick([-3600, 0, 3600])
        : 0;
      if (ahead !== 0) {
        this.#tell(
          `${name}'s clock is an hour ${ahead > 0 ? "ahead" : "behind"}`,
        );
      }
      return new SimulatedComputer({
        clockMs: () => ROUND_START_MS + (this.#seconds + ahead) * 1000,
        device,
        files: this.#files,
        folderDir: this.#folderDir,
        machineDir: path.join(root, name),
        name,
        onError: (error) => {
          this.#broke(`${name}'s app reported ${String(error)}`);
        },
      });
    });
  }

  get operations(): number {
    return this.#files.operations;
  }

  async run(): Promise<void> {
    const steps = this.#random.int(6, MOST_STEPS);
    for (let step = 0; step < steps; step++) {
      await this.#step();
    }
    await this.#goQuiet();
    await this.#check();
    if (this.result.broken.length + this.result.known.length === 0) {
      await this.#trashWhileQuiet();
    }
  }

  dispose(): void {
    for (const computer of this.#computers) {
      computer.dispose();
    }
    this.#putBack();
  }

  async #step(): Promise<void> {
    this.#passTime(this.#random.int(1, 60));
    const computer = this.#random.pick(this.#computers);
    this.#startAgain(computer);
    const here = this.#chats.filter((each) => computer.has(each));
    const chat = this.#random.pick(
      here.length > 0 && this.#random.chance(0.9) ? here : this.#chats,
    );
    const { name } = computer;
    switch (this.#pickStep(computer, chat)) {
      case "die": {
        const which = this.#random.pick(["app", "copier"] as const);
        this.#tell(`${name}'s ${which} is about to die`);
        computer.dieSoon(which, this.#random.int(0, 12));
        return;
      }
      case "evict": {
        const file = this.#random.pick(this.#filesOfFolder());
        this.#tell(
          `${name}'s cloud service keeps ${path.basename(file)} of ${nameOf(path.basename(path.dirname(file)))} by name only`,
        );
        computer.evicted.add(file);
        return;
      }
      case "folder back":
        this.#bringFolderBack();
        return;
      case "folder lost":
        this.#loseFolder();
        return;
      case "look":
        this.#tell(`${name} looks for changes`);
        await this.#finishOrLeave(computer.look());
        return;
      case "newer build":
        this.#tell(`${name} opens ${nameOf(chat)} in a newer build`);
        await computer.setInNewerBuild(chat);
        return;
      case "older build": {
        const message = ++this.#written;
        this.#tell(
          `${name} says ${message} in ${nameOf(chat)}, in an older build`,
        );
        this.#says(computer, chat, message);
        this.#fromOlderBuild.add(messageId(message));
        await computer.sayInOlderBuild(chat, message);
        this.#took(chat, message);
        return;
      }
      case "open":
        this.#tell(`${name} opens ${nameOf(chat)}`);
        await computer.open(chat);
        return;
      case "put back":
        this.#tell(`${name} puts back ${nameOf(chat)}`);
        this.#putBackChats.add(chat);
        await computer.putBack(chat);
        return;
      case "rename": {
        const title = `title ${++this.#written}`;
        this.#tell(`${name} renames ${nameOf(chat)} to ${title}`);
        const shown = await computer.rename(chat, title);
        if (shown !== undefined && shown !== title) {
          this.#broke("A rename did not stand on the computer it was made on");
        }
        return;
      }
      case "say":
        await this.#say(computer, chat);
        return;
      case "send":
        this.#tell(`${name} sends what it has`);
        await this.#finishOrLeave(computer.send());
        return;
      case "trash":
        this.#tell(`${name} deletes ${nameOf(chat)}`);
        this.#trashed.add(chat);
        await computer.trash(chat);
        return;
      case "turn":
        await this.#turn(computer, chat);
        return;
    }
  }

  /** One of the steps that can happen to the chat on the computer, by this round's odds. */
  #pickStep(computer: SimulatedComputer, chat: ChatId): Step {
    const isStarted = this.#started.has(chat);
    const isHere = isStarted && computer.has(chat);
    const isInTrash = computer.isInTrash(chat);
    const has = (trouble: Trouble) => this.#troubles.has(trouble);
    const can: Record<Step, boolean> = {
      die: has("crashes"),
      evict: has("evicted files") && this.#filesOfFolder().length > 0,
      "folder back": this.#listedAsLost !== undefined,
      "folder lost": has("folder lost") && this.#listedAsLost === undefined,
      look: true,
      "newer build": has("other builds") && isHere,
      "older build":
        has("other builds") && isHere && computer.canRunOlderBuild(chat),
      open: isHere,
      "put back": isInTrash,
      rename: isHere,
      say: isHere || !isStarted,
      send: true,
      trash: has("trash") && isHere && !isInTrash,
      turn: isHere,
    };
    return this.#random.pick(
      STEPS.flatMap((step) =>
        can[step]
          ? Array.from({ length: this.#odds.get(step) ?? 1 }, () => step)
          : [],
      ),
    );
  }

  async #say(computer: SimulatedComputer, chat: ChatId): Promise<void> {
    const isNew = !this.#started.has(chat);
    const message = ++this.#written;
    this.#tell(`${computer.name} says ${message} in ${nameOf(chat)}`);
    this.#says(computer, chat, message);
    if (isNew) {
      // The app makes a new chat's folder before anything is written in it.
      fs.mkdirSync(computer.chatDir(chat), { recursive: true });
      this.#started.add(chat);
    }
    if (await computer.say(chat, message, isNew)) {
      this.#took(chat, message);
    }
  }

  /** Ends the turn the computer has under way in the chat, or begins one. */
  async #turn(computer: SimulatedComputer, chat: ChatId): Promise<void> {
    const turns = this.#turns.get(chat) ?? [];
    this.#turns.set(chat, turns);
    const launch = computer.launches;
    const underWay = turns.findLast(
      (turn) => turn.computer === computer && turn.launch === launch,
    );
    if (underWay && !underWay.how && !underWay.isUnsure) {
      const reply = ++this.#written;
      underWay.how = this.#random.pick(["failed", "finished", "stopped"]);
      this.#tell(
        `${computer.name} ends its turn in ${nameOf(chat)} with ${reply}, ${underWay.how}`,
      );
      if (await computer.endTurn(chat, reply, underWay.how)) {
        this.#took(chat, reply);
      } else {
        underWay.isUnsure = true;
      }
      return;
    }
    this.#tell(`${computer.name} begins a turn in ${nameOf(chat)}`);
    const begun = await computer.beginTurn(chat);
    if (begun) {
      const { message, written } = begun;
      turns.push({ computer, isUnsure: !written, launch, message });
    }
  }

  #says(computer: SimulatedComputer, chat: ChatId, message: number): void {
    const launch = computer.launches;
    this.#saidBy.set(messageId(message), { chat, computer, launch });
  }

  #took(chat: ChatId, message: number): void {
    const said = this.#said.get(chat) ?? new Set();
    said.add(messageId(message));
    this.#said.set(chat, said);
  }

  /** Lets work go on to its end, or leaves it part done behind what comes next. */
  async #finishOrLeave(work: Promise<unknown>): Promise<void> {
    const ended = work.catch(() => undefined);
    if (this.#random.chance(0.5)) {
      await this.#files.until(ended);
    } else {
      await this.#files.some(this.#random.int(0, 30));
    }
  }

  /**
   * The workspace folder goes: moved in Finder or its drive pulled, so it is
   * not there, or emptied by the service, which leaves the folders in it.
   */
  #loseFolder(): void {
    const isEmptied = this.#random.chance(0.5);
    this.#tell(
      `The workspace folder is ${isEmptied ? "emptied" : "moved away"}`,
    );
    this.#listedAsLost = new Map(
      this.#computers.map((computer) => [
        computer,
        this.#chats.filter((chat) => computer.has(chat)),
      ]),
    );
    fs.renameSync(this.#folderDir, this.#lostDir());
    if (isEmptied) {
      fs.mkdirSync(path.join(this.#folderDir, "chats"), { recursive: true });
    }
  }

  /**
   * The folder is back as it was, and no computer took a chat off its list
   * or wrote in the folder's place meanwhile, but for the one file each may
   * have been sending as it went: the service brings the two together, the
   * longer of a file in both the later.
   */
  #bringFolderBack(): void {
    this.#tell("The workspace folder is back");
    const written = filesUnder(this.#folderDir);
    if (written.length > this.#computers.length) {
      this.#broke(
        `${written.join(", ")} was written while the folder was lost`,
      );
    }
    for (const file of written) {
      const to = path.join(
        this.#lostDir(),
        path.relative(this.#folderDir, file),
      );
      if (!fs.existsSync(to) || fs.statSync(to).size < fs.statSync(file).size) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(file, to);
      }
    }
    for (const [computer, chats] of this.#listedAsLost ?? []) {
      for (const chat of chats) {
        if (!this.#trashed.has(chat) && !computer.has(chat)) {
          this.#broke(
            `${nameOf(chat)} left ${computer.name}'s list while the folder was lost`,
          );
        }
      }
    }
    this.#listedAsLost = undefined;
    removeEntrySync(this.#folderDir);
    fs.renameSync(this.#lostDir(), this.#folderDir);
  }

  #lostDir(): string {
    return `${this.#folderDir} elsewhere`;
  }

  /** Has every computer finish what it was doing and hear of all the others did, with nothing going wrong. */
  async #goQuiet(): Promise<void> {
    if (this.#listedAsLost !== undefined) {
      this.#bringFolderBack();
    }
    for (const computer of this.#computers) {
      computer.dieNoMore();
    }
    await this.#files.untilQuiet();
    for (let turn = 0; turn < TURNS_UNTIL_EVEN; turn++) {
      await this.#openCutOff();
      for (const computer of this.#computers) {
        this.#startAgain(computer);
        await this.#files.untilQuiet();
        this.#passTime(ms("2 hours") / 1000);
        for (const work of [
          () => computer.look(),
          () => computer.send(),
          () => computer.look(),
        ]) {
          await this.#files.until(work());
          await this.#files.untilQuiet();
          this.#passTime(60);
        }
      }
    }
  }

  /** Opens each chat where an app there ended partway through a turn, or before a message's began, which closes it. */
  async #openCutOff(): Promise<void> {
    for (const chat of this.#started) {
      const left = [
        ...(this.#turns.get(chat) ?? []),
        ...[...this.#saidBy.values()].filter((said) => said.chat === chat),
      ];
      for (const computer of this.#computers) {
        this.#startAgain(computer);
        if (
          computer.has(chat) &&
          left.some(
            (each) =>
              each.computer === computer && each.launch < computer.launches,
          )
        ) {
          await computer.open(chat);
        }
      }
    }
  }

  /** Whether each chat is the same everywhere, with all that was said in it. */
  async #check(): Promise<void> {
    for (const chat of this.#started) {
      const problems = await this.#problemsOf(chat);
      const traces = this.#tracesOf(chat);
      for (const problem of problems) {
        (isKnownTrashRace(problem, traces)
          ? this.result.known
          : this.result.broken
        ).push(problem.what);
      }
    }
  }

  async #problemsOf(chat: ChatId): Promise<Problem[]> {
    const problems: Problem[] = [];
    const said = [...(this.#said.get(chat) ?? [])];
    const inFolder = path.join(this.#folderDir, "chats", chat);
    const places = [
      ...this.#computers.map((computer) => computer.chatDir(chat)),
      inFolder,
    ];
    const there = places.filter(hasRecords);
    if (there.length === 0) {
      const kept = this.#keptOf(chat);
      const lost = said.filter((message) => !kept.has(message));
      if (said.length > 0 && !this.#trashed.has(chat)) {
        problems.push({
          missing: said,
          what: `${nameOf(chat)} is gone, and nobody deleted it`,
        });
      } else if (lost.length > 0) {
        problems.push({
          missing: lost,
          what: `A message of ${nameOf(chat)} went with it for good`,
        });
      } else if (said.length > 0 && places.some((dir) => fs.existsSync(dir))) {
        problems.push({
          missing: said,
          what: `An empty folder is left of ${nameOf(chat)}`,
        });
      }
      return problems;
    }
    if (there.length < places.length) {
      const live = new Set(there.flatMap((dir) => [...saidIn(dir)]));
      problems.push({
        missing: said.filter((message) => !live.has(message)),
        what: `${nameOf(chat)} is on one computer and not the other`,
      });
      return problems;
    }
    const titles = new Set<string>();
    for (const computer of this.#computers) {
      const shown = await computer.open(chat);
      titles.add(shown.title ?? "no title");
      const missing = said.filter((message) => !shown.messages.has(message));
      if (missing.length > 0) {
        problems.push({
          missing,
          what: `${computer.name} shows ${nameOf(chat)} without a message said in it`,
        });
      }
    }
    if (titles.size > 1) {
      problems.push({
        missing: [...titles],
        what: `${nameOf(chat)} has a different title on each computer`,
      });
    }
    if (problems.length === 0) {
      problems.push(...(await this.#turnProblemsOf(chat)));
    }
    for (const { device, name } of this.#computers) {
      if (
        places
          .flatMap(filesUnder)
          .some((file) => file.endsWith(`${device}.jsonl`) && repeats(file))
      ) {
        problems.push({
          missing: [],
          repeatsNumber: true,
          what: `${name} used a line's number twice in one file of ${nameOf(chat)}`,
        });
      }
    }
    return problems;
  }

  /**
   * Whether both computers read the same turns in the chat, each as its app
   * left it: ended as it wrote, cut off where it went without a word, and
   * under way where it is there still. A message said by an app that ended
   * before its turn began can have one more, cut off, first. A chat deleted and put back can have
   * lost the end of a log, so there only that both read the same.
   */
  async #turnProblemsOf(chat: ChatId): Promise<Problem[]> {
    const [first, second] = await Promise.all(
      this.#computers.map(async (computer) =>
        (await computer.turnsOf(chat)).map((turn) => ({
          device: turn.device,
          how: turn.ended?.how ?? "under way",
          message: turn.message,
          replies: turn.replies.map(({ id }) => id),
          standing: turn.standing,
        })),
      ),
    );
    const problems: Problem[] = [];
    if (!isEqual(first, second)) {
      problems.push({
        missing: [],
        what: `The turns of ${nameOf(chat)} read differently on each computer`,
      });
    }
    if (this.#trashed.has(chat)) {
      return problems;
    }
    const begun = group(
      this.#turns.get(chat) ?? [],
      ({ computer, message }) => `${computer.name}'s of ${message}`,
    );
    for (const [whose, turns = []] of Object.entries(begun)) {
      const [turn] = turns;
      if (!turn || turns.some(({ isUnsure }) => isUnsure)) {
        continue;
      }
      const left = turns.map(
        ({ computer, how, launch }) =>
          how ?? (launch === computer.launches ? "under way" : "cutOff"),
      );
      const read = (first ?? [])
        .filter(
          ({ device, message }) =>
            device === turn.computer.device && message === turn.message,
        )
        .map(({ how }) => how);
      const said = this.#saidBy.get(turn.message);
      const isCutOffFirst =
        said?.computer === turn.computer &&
        said.launch < turn.launch &&
        isEqual(read, ["cutOff", ...left]);
      if (!isEqual(read, left) && !isCutOffFirst) {
        problems.push({
          missing: [],
          what: `${whose} in ${nameOf(chat)} were left ${left.join(", ")} and read ${read.join(", ")}`,
        });
      }
    }
    return problems;
  }

  /** What a delete and a put back left of the chat, for `isKnownTrashRace`. */
  #tracesOf(chat: ChatId): Parameters<typeof isKnownTrashRace>[1] {
    const inFolder = new Set(
      filesUnder(path.join(this.#folderDir, "chats", chat)).map((file) =>
        path.basename(file),
      ),
    );
    const live = this.#computers.flatMap((computer) =>
      filesUnder(computer.chatDir(chat)),
    );
    return {
      fromOlderBuild: this.#fromOlderBuild,
      inTrash: new Set(
        this.#computers.flatMap(({ layout, trashDir }) =>
          [trashDir, layout.trashedFromFolderDir].flatMap((dir) => [
            ...saidIn(path.join(dir, chat)),
          ]),
        ),
      ),
      passedOver: new Set(live.flatMap(passedOverIn)),
      setAside: new Set(
        live
          .filter(
            (file) =>
              file.includes("-aside-") && !inFolder.has(path.basename(file)),
          )
          .flatMap(recordsIn)
          .flatMap(({ message }) => message?.id ?? []),
      ),
      wasPutBack: this.#putBackChats.has(chat),
      wasTrashed: this.#trashed.has(chat),
    };
  }

  /** With nothing else under way, a delete is seen everywhere, and so is its put back. */
  async #trashWhileQuiet(): Promise<void> {
    if (!this.#troubles.has("trash")) {
      return;
    }
    const chat = [...this.#started].find((each) =>
      this.#computers.every((computer) => computer.has(each)),
    );
    const computer =
      chat && this.#computers.find((each) => !each.isInTrash(chat));
    if (!chat || !computer) {
      return;
    }
    this.#tell(`All is quiet, and ${computer.name} deletes ${nameOf(chat)}`);
    this.#trashed.add(chat);
    await computer.trash(chat);
    await this.#goQuiet();
    if (this.#computers.some((each) => each.has(chat))) {
      this.#broke(`${nameOf(chat)} was deleted and is still on a computer`);
    }
    this.#tell(`${computer.name} puts it back`);
    this.#putBackChats.add(chat);
    await computer.putBack(chat);
    await this.#goQuiet();
    if (!this.#computers.every((each) => each.has(chat))) {
      this.#broke(`${nameOf(chat)} was put back and is not on every computer`);
    }
    await this.#check();
  }

  #startAgain(computer: SimulatedComputer): void {
    const started = computer.startAgain();
    if (started) {
      this.#tell(`${computer.name}'s ${started} starts again`);
    }
  }

  #passTime(seconds: number): void {
    this.#seconds += seconds;
    vi.setSystemTime(ROUND_START_MS + this.#seconds * 1000);
  }

  #tell(what: string): void {
    this.result.story.push(what);
  }

  #broke(what: string): void {
    this.result.broken.push(what);
  }

  /** The messages of a deleted chat that are kept: in a Trash, or for its put back. */
  #keptOf(chat: ChatId): ReadonlySet<string> {
    return new Set(
      this.#computers.flatMap(({ layout, trashDir }) =>
        [trashDir, layout.removedDir, layout.trashedFromFolderDir].flatMap(
          (dir) => [...saidIn(path.join(dir, chat))],
        ),
      ),
    );
  }

  #filesOfFolder(): string[] {
    return filesUnder(path.join(this.#folderDir, "chats")).filter(
      (file) => !path.basename(file).startsWith("."),
    );
  }
}

/** What the story calls a chat. */
function nameOf(chat: string): string {
  return chat.includes("garden") ? "the garden chat" : "the trip chat";
}

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted();
}

/** Whether a chat's folder has any records, one emptied, or begun as the app died, having none. */
function hasRecords(chatDir: string): boolean {
  return filesUnder(chatDir).some(
    (file) => file.endsWith(".jsonl") && recordsIn(file).length > 0,
  );
}

/** The messages and titles in a chat's files. */
function saidIn(chatDir: string): Set<string> {
  return new Set(
    filesUnder(chatDir)
      .filter((file) => file.endsWith(".jsonl"))
      .flatMap(recordsIn)
      .flatMap(({ message, value }) => [message?.id, value?.text])
      .filter((each) => each !== undefined),
  );
}

/** Whether a line's number is not past the one before it, as every reader needs. */
function repeats(file: string): boolean {
  const seqs = seqsIn(file);
  return seqs.some((seq, line) => line > 0 && seq <= (seqs[line - 1] ?? -1));
}

/** The messages on lines whose number is not past every one before, which readers pass over. */
function passedOverIn(file: string): string[] {
  let last = -1;
  return recordsIn(file).flatMap(({ message, seq }) => {
    if (seq > last) {
      last = seq;
      return [];
    }
    return message ? [message.id] : [];
  });
}
