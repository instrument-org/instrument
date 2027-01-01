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
import {
  isKnownTrashRace,
  isOfChatMovedAside,
  type Problem,
} from "./known-trash-races";
import {
  type ArchivedLine,
  archivedIn,
  deletionProblem,
  marksIn,
  type NotedDelete,
  sharingNumbers,
  readsIn,
  unreadOfGone,
} from "./deletion-check";

/**
 * One round: two computers share a workspace folder, a seed picks what happens
 * on them and in what order every file operation of it lands, and then all
 * goes quiet and both must have the same chats with everything said in them,
 * a chat deleted exactly when some delete had read all of it
 * (`deletion-check.ts`), and, in the rounds whose computers remove what was
 * deleted, nothing left anywhere of one that is.
 */

const CHATS = ["2026-12-01-trip-plans-7k3q", "2026-12-02-garden-9x2m"].map(
  (chat) => ChatIdSchema.parse(chat),
);

/** What may go wrong in a round, beside people writing in its chats. */
const TROUBLES = [
  "clocks apart",
  "crashes",
  "deletes",
  "evicted files",
  "folder lost",
  "other builds",
  "removals",
  "trash",
] as const;
type Trouble = (typeof TROUBLES)[number];

/** A round this long finds what one of half its steps does not. */
const MOST_STEPS = 30;

/** How long each computer is left alone at a time as all goes quiet: with removals, long enough that a day is over for each. */
const QUIET_S = { removing: ms("7 hours") / 1000, still: ms("2 hours") / 1000 };

/** Enough looks and sends by each computer in turn for everything written to reach the other and come back. */
const TURNS_UNTIL_EVEN = 4;

const STEPS = [
  "archive",
  "delete",
  "die",
  "evict",
  "folder back",
  "folder lost",
  "look",
  "newer build",
  "older build",
  "open",
  "put back",
  "put back from trash",
  "remove",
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
  /** A delete began to stop it, so whether its end is written is for that to say. */
  isStopping?: true;
  /** Which launch of the app it ran in. */
  launch: number;
  message: StoreId.Message;
  /** The begin or the end is being written, or its app ended as it was or a delete stopped it then, so how it reads is not known. */
  isUnsure: boolean;
}

export interface RoundResult {
  /** Of the chats deleted by a mark, how many were gone for good as all went quiet, how many were still deleted, and how many were listed again. */
  deletes: { removed: number; stood: number; undone: number };
  /** What broke that no known limit explains, each in plain words. */
  broken: string[];
  /** What broke as `known-trash-races.ts` or `deletion-check.ts` says it may. */
  known: string[];
  /** How many file operations it took. */
  operations: number;
  /** What happened, in order. */
  story: string[];
}

export async function runRound(
  seed: number,
  root: string,
  { isSplit = false }: { isSplit?: boolean } = {},
): Promise<RoundResult> {
  const round = new Round(createRandom(seed), root, isSplit);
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
    deletes: { removed: 0, stood: 0, undone: 0 },
    broken: [],
    known: [],
    operations: 0,
    story: [],
  };
  readonly #chats: ChatId[];
  readonly #computers: SimulatedComputer[];
  /** The lines that said each chat was archived or not, as each was written. */
  readonly #archived = new Map<ChatId, ArchivedLine[]>();
  /** What was said to keep each chat listed until a delete had read it, as `readsIn` names it. */
  readonly #keeps = new Map<ChatId, Set<string>>();
  /** The marks in each chat as a computer purged it, as `marksIn` names them. */
  readonly #purged = new Map<ChatId, Set<string>>();
  /** The deletes made by a mark, by chat. */
  readonly #deletes = new Map<ChatId, NotedDelete[]>();
  readonly #files: SimulatedFiles;
  readonly #folderDir: string;
  /** The workspace folder, and its other half where a sync service split it. */
  readonly #halves: readonly string[];
  /** The messages an older build wrote straight into the workspace folder. */
  readonly #fromOlderBuild = new Set<string>();
  /** The messages and put backs written after a message an older build put straight into the workspace folder, whose lines can share a number with it. */
  readonly #besideOlderBuild = new Set<string>();
  /** While the workspace folder is lost, the chats each computer listed as it went. */
  #listedAsLost: ReadonlyMap<SimulatedComputer, readonly ChatId[]> | undefined;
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
  /** The messages, deletes and put backs the app said it took, by chat. */
  readonly #said = new Map<ChatId, Set<string>>();
  #seconds = 0;
  /** Chats with a session, so with records to look for. */
  readonly #started = new Set<ChatId>();
  readonly #trashed = new Set<ChatId>();
  readonly #troubles: ReadonlySet<Trouble>;
  /** The turns begun in each chat, oldest first. */
  readonly #turns = new Map<ChatId, RoundTurn[]>();
  /** Each time the person unarchived a chat, as `readsIn` names it. */
  readonly #unarchives = new Set<string>();
  #written = 0;

  /**
   * With `isSplit`, the workspace folder is in two halves, as a sync service
   * leaves one two computers each made: A has both, and B has only its own,
   * under whatever name. No build there deletes by the Trash, which says a
   * chat is gone only by its not being in the one half that computer has.
   */
  constructor(random: Random, root: string, isSplit: boolean) {
    this.#random = random;
    this.#troubles = new Set(
      TROUBLES.filter(() => random.chance(0.6)).filter(
        (trouble) => !isSplit || trouble !== "trash",
      ),
    );
    this.#odds = new Map(STEPS.map((step) => [step, random.int(1, 6)]));
    this.#chats = random.chance(0.6) ? CHATS.slice(0, 1) : CHATS;
    this.#folderDir = path.join(root, "workspace");
    this.#halves = isSplit
      ? [this.#folderDir, `${this.#folderDir} (1)`]
      : [this.#folderDir];
    this.#files = new SimulatedFiles(random);
    this.#putBack = this.#files.install();
    const onTrashBuild = this.#troubles.has("trash")
      ? random.pick([DEVICE_A, DEVICE_B])
      : undefined;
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
      const usesTrash = device === onTrashBuild;
      if (usesTrash) {
        this.#tell(`${name} is on a build that deletes by the Trash`);
      }
      return new SimulatedComputer({
        clockMs: () => ROUND_START_MS + (this.#seconds + ahead) * 1000,
        device,
        files: this.#files,
        folderDir:
          (device === DEVICE_B ? this.#halves.at(-1) : undefined) ??
          this.#folderDir,
        machineDir: path.join(root, name),
        name,
        onError: (error) => {
          (isOfChatMovedAside(error, this.#trashed)
            ? this.result.known
            : this.result.broken
          ).push(`${name}'s app reported ${String(error).replace(root, "")}`);
        },
        onPurging: (chat) => {
          this.#tell(`${name} removes ${nameOf(chat)} for good`);
          this.#purged.set(
            chat,
            new Set([
              ...(this.#purged.get(chat) ?? []),
              ...["chats", "removed"].flatMap((dir) =>
                marksIn(path.join(root, name, "records", dir, chat)),
              ),
            ]),
          );
        },
        onStopping: (chat) => this.#stopping(name, chat),
        removes: this.#troubles.has("removals"),
        usesTrash,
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
    this.#countDeletes();
    for (const goOn of [
      () => this.#deleteWhileQuiet(),
      () => this.#goAwayWhileQuiet(),
      () => this.#trashWhileQuiet(),
    ]) {
      if (this.result.broken.length + this.result.known.length === 0) {
        await goOn();
      }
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
      case "archive":
        await this.#archive(computer, chat);
        return;
      case "delete":
        // With a project's delete, every chat here goes, one after another.
        await this.#delete(
          computer,
          this.#random.chance(0.3)
            ? this.#chats.filter((each) => computer.lists(each))
            : [chat],
        );
        return;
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
        this.#keeps.get(chat)?.add(messageId(message));
        return;
      }
      case "open":
        this.#tell(`${name} opens ${nameOf(chat)}`);
        await computer.open(chat);
        return;
      case "put back":
        await this.#putBackDeleted(
          computer,
          this.#random.chance(0.3)
            ? this.#chats.filter((each) => computer.hasDeleted(each))
            : [chat],
        );
        return;
      case "put back from trash":
        this.#tell(`${name} puts back ${nameOf(chat)} from its Trash`);
        this.#putBackChats.add(chat);
        await computer.putBack(chat);
        return;
      case "remove":
        this.#tell(`${name} looks for what is due to be removed`);
        await this.#finishOrLeave(computer.removeDue());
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
        this.#tell(`${name} moves ${nameOf(chat)} to its Trash`);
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
    const isListed = isStarted && computer.lists(chat);
    const isInTrash = computer.isInTrash(chat);
    const has = (trouble: Trouble) => this.#troubles.has(trouble);
    const can: Record<Step, boolean> = {
      archive: has("deletes") && isListed,
      delete: has("deletes") && isListed && !computer.usesTrash,
      die: has("crashes"),
      evict: has("evicted files") && this.#filesOfFolder().length > 0,
      "folder back": this.#listedAsLost !== undefined,
      "folder lost": has("folder lost") && this.#listedAsLost === undefined,
      look: true,
      "newer build": has("other builds") && isHere,
      "older build":
        has("other builds") && isHere && computer.canRunOlderBuild(chat),
      open: isHere,
      "put back": computer.hasDeleted(chat),
      "put back from trash": isInTrash,
      remove: has("removals") && !computer.usesTrash,
      rename: isListed,
      say: isListed || !isStarted,
      send: true,
      trash: computer.usesTrash && isHere && !isInTrash,
      turn: isListed,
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
      this.#keeps.set(chat, new Set());
    }
    if (await computer.say(chat, message, isNew)) {
      this.#took(chat, message);
      this.#keeps.get(chat)?.add(messageId(message));
      this.#noteBesideOlderBuild(computer, chat, messageId(message));
    }
  }

  /** Notes a message or a put back just written, as `readsIn` names it, where its line can share a number with an older build's. */
  #noteBesideOlderBuild(
    computer: SimulatedComputer,
    chat: ChatId,
    written: string,
  ): void {
    const dir = computer.chatDir(chat);
    const here = readsIn(dir);
    if (
      sharingNumbers(dir).has(written) ||
      [...(this.#keeps.get(chat) ?? [])].some(
        (each) => this.#fromOlderBuild.has(each) && !here.has(each),
      )
    ) {
      this.#besideOlderBuild.add(written);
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
      underWay.isUnsure = true;
      this.#tell(
        `${computer.name} ends its turn in ${nameOf(chat)} with ${reply}, ${underWay.how}`,
      );
      if (await computer.endTurn(chat, reply, underWay.how)) {
        this.#took(chat, reply);
        underWay.isUnsure = underWay.isStopping ?? false;
      }
      return;
    }
    this.#tell(`${computer.name} begins a turn in ${nameOf(chat)}`);
    const before = turns.length;
    const isWritten = await computer.beginTurn(chat, (message) => {
      turns.push({ computer, isUnsure: true, launch, message });
    });
    const turn = turns[before];
    if (turn && isWritten && !turn.isStopping) {
      turn.isUnsure = false;
    }
  }

  #says(computer: SimulatedComputer, chat: ChatId, message: number): void {
    const launch = computer.launches;
    this.#saidBy.set(messageId(message), { chat, computer, launch });
  }

  /** Archives the chat, or unarchives it where the computer shows it archived. */
  async #archive(computer: SimulatedComputer, chat: ChatId): Promise<void> {
    const dir = computer.chatDir(chat);
    const isArchived = archivedIn(dir, computer.usesTrash)?.value ?? false;
    this.#tell(
      `${computer.name} ${isArchived ? "unarchives" : "archives"} ${nameOf(chat)}`,
    );
    const before = readsIn(dir);
    if (!(await computer.archive(chat, !isArchived))) {
      this.#broke("Archiving did not stand on the computer it was made on");
    }
    for (const each of readsIn(dir)) {
      if (!before.has(each) && each.startsWith("unarchived")) {
        this.#unarchives.add(each);
        this.#keeps.get(chat)?.add(each);
      }
    }
    this.#noteArchived(chat, dir);
  }

  #noteArchived(chat: ChatId, dir: string): void {
    const newest = archivedIn(dir, true);
    if (newest) {
      this.#archived.set(chat, [...(this.#archived.get(chat) ?? []), newest]);
    }
  }

  /** Has the computer delete each of the chats, noting what was in each before and after its delete was written. */
  async #delete(
    computer: SimulatedComputer,
    chats: readonly ChatId[],
  ): Promise<void> {
    this.#tell(`${computer.name} deletes ${chats.map(nameOf).join(" and ")}`);
    const at = computer.now();
    await computer.delete(chats, (chat) => {
      const dir = computer.chatDir(chat);
      const { device } = computer;
      const atLeast = readsIn(dir);
      const before = new Set(marksIn(dir));
      return (isDone) => {
        const marks = marksIn(dir).filter(
          (each) => each.startsWith("delete") && !before.has(each),
        );
        // A delete by the Trash elsewhere can have moved the chat's files
        // aside meanwhile, and a put back there be bringing them in again.
        const atMost = new Set([
          ...atLeast,
          ...readsIn(dir),
          ...readsIn(path.join(computer.layout.arrivingDir, chat)),
          ...readsIn(path.join(computer.layout.removedDir, chat)),
        ]);
        const deletes = this.#deletes.get(chat) ?? [];
        this.#deletes.set(chat, [
          ...deletes,
          ...(marks.length > 0
            ? marks
            : [`delete by ${device} at ${at.toISOString()}`]
          ).map((mark) => ({ atLeast, atMost, mark })),
        ]);
        this.#noteArchived(chat, dir);
        for (const mark of isDone ? marks : []) {
          this.#noted(chat, mark);
        }
        if (isDone && computer.lists(chat)) {
          this.#tell(`Something new came into ${nameOf(chat)}, which stays`);
        }
      };
    });
  }

  async #putBackDeleted(
    computer: SimulatedComputer,
    chats: readonly ChatId[],
  ): Promise<void> {
    this.#tell(`${computer.name} puts back ${chats.map(nameOf).join(" and ")}`);
    const at = computer.now();
    await computer.putBackDeleted(chats, (chat, isDone) => {
      this.#noteArchived(chat, computer.chatDir(chat));
      if (isDone) {
        const mark = `putBack by ${computer.device} at ${at.toISOString()}`;
        this.#noted(chat, mark);
        this.#keeps.get(chat)?.add(mark);
        this.#noteBesideOlderBuild(computer, chat, mark);
      }
    });
  }

  /** A delete is stopping the computer's turn in the chat; answers what to call once that is written. */
  #stopping(name: string, chat: ChatId): () => void {
    const turn = this.#turns
      .get(chat)
      ?.findLast(({ computer }) => computer.name === name);
    if (!turn) {
      return () => undefined;
    }
    turn.isStopping = true;
    if (turn.how) {
      // Its end is being written too, and whichever comes first stands.
      return () => undefined;
    }
    turn.isUnsure = true;
    return () => {
      turn.how = "stopped";
      turn.isUnsure = false;
    };
  }

  #took(chat: ChatId, message: number): void {
    this.#noted(chat, messageId(message));
  }

  #noted(chat: ChatId, what: string): void {
    const said = this.#said.get(chat) ?? new Set();
    said.add(what);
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
    try {
      fs.renameSync(this.#folderDir, this.#lostDir());
    } catch (error) {
      const isRefused =
        error instanceof Error && "code" in error && error.code === "EPERM";
      // Windows moves no folder a program has a file open in.
      if (process.platform !== "win32" || !isRefused) {
        throw error;
      }
      this.#tell("It stays, with a file in it open");
      return;
    }
    this.#listedAsLost = new Map(
      this.#computers.map((computer) => [
        computer,
        this.#chats.filter((chat) => computer.has(chat)),
      ]),
    );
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
        if (
          !this.#trashed.has(chat) &&
          !this.#purged.has(chat) &&
          !computer.has(chat)
        ) {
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

  /**
   * Has every computer, or only `on`, finish what it was doing and hear of
   * all the others did, with nothing going wrong.
   */
  async #goQuiet(
    on: readonly SimulatedComputer[] = this.#computers,
  ): Promise<void> {
    if (this.#listedAsLost !== undefined) {
      this.#bringFolderBack();
    }
    for (const computer of on) {
      computer.dieNoMore();
    }
    await this.#files.untilQuiet();
    for (let turn = 0; turn < TURNS_UNTIL_EVEN; turn++) {
      await this.#openCutOff(on);
      for (const computer of on) {
        this.#startAgain(computer);
        await this.#files.untilQuiet();
        this.#passTime(
          this.#troubles.has("removals") ? QUIET_S.removing : QUIET_S.still,
        );
        for (const work of [
          () => computer.removeDue(),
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
  async #openCutOff(on: readonly SimulatedComputer[]): Promise<void> {
    for (const chat of this.#started) {
      const left = [
        ...(this.#turns.get(chat) ?? []),
        ...[...this.#saidBy.values()].filter((said) => said.chat === chat),
      ];
      for (const computer of on) {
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

  #countDeletes(): void {
    const { deletes } = this.result;
    for (const chat of this.#started) {
      const [there] = this.#computers.filter(
        (computer) => !computer.usesTrash && computer.has(chat),
      );
      if (!there && this.#purged.has(chat)) {
        deletes.removed += 1;
      } else if (there?.hasDeleted(chat)) {
        deletes.stood += 1;
      } else if (
        there &&
        marksIn(there.chatDir(chat)).some((mark) => mark.startsWith("delete"))
      ) {
        deletes.undone += 1;
      }
    }
  }

  /** Whether each chat is the same everywhere, with all that was said in it. */
  async #check(): Promise<void> {
    for (const chat of this.#started) {
      const problems = await this.#problemsOf(chat);
      const traces = this.#tracesOf(chat);
      for (const problem of problems) {
        (problem.isKnown || isKnownTrashRace(problem, traces)
          ? this.result.known
          : this.result.broken
        ).push(problem.what);
      }
    }
  }

  async #problemsOf(chat: ChatId): Promise<Problem[]> {
    const problems: Problem[] = [];
    const said = [...(this.#said.get(chat) ?? [])];
    const places = [
      ...this.#computers.map((computer) => computer.chatDir(chat)),
      ...this.#halves.map((half) => path.join(half, "chats", chat)),
    ];
    const there = places.filter(hasRecords);
    if (there.length === 0 && this.#purged.has(chat)) {
      return this.#problemsOfRemoved(chat);
    }
    if (there.length === 0) {
      const kept = this.#keptOf(chat);
      // A mark says something only of a chat that is somewhere.
      const lost = said.filter((each) => !kept.has(each) && !isMark(each));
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
    // A half needs none of a chat the computer that has only the other wrote.
    const isEverywhere =
      this.#computers.every((computer) => hasRecords(computer.chatDir(chat))) &&
      this.#halves.some((half) => hasRecords(path.join(half, "chats", chat)));
    if (!isEverywhere) {
      const live = new Set(there.flatMap((dir) => [...saidIn(dir)]));
      problems.push({
        isKnown: this.#trashed.has(chat),
        missing: said.filter((message) => !live.has(message)),
        what: `${nameOf(chat)} is on one computer and not the other`,
      });
      return problems;
    }
    const purged = this.#purged.get(chat) ?? new Set();
    // A computer that removed the chat with a line no other had yet took the
    // line with it, which its delete had read.
    const readByPurge = new Set(
      (this.#deletes.get(chat) ?? [])
        .filter(({ mark }) => purged.has(mark))
        .flatMap(({ atMost }) => [...atMost]),
    );
    const titles = new Set<string>();
    for (const computer of this.#computers) {
      const shown = await computer.open(chat);
      titles.add(shown.title ?? "no title");
      const marks = new Set(marksIn(computer.chatDir(chat)));
      const missing = said.filter(
        (each) =>
          !shown.messages.has(each) && !marks.has(each) && !purged.has(each),
      );
      if (missing.length > 0) {
        const messages = missing.filter((each) => !isMark(each));
        problems.push({
          isKnown:
            missing.every(
              (each) =>
                readByPurge.has(each) ||
                // As in `#problemsOfRemoved`: its line can have had the number
                // of one the delete had read.
                this.#fromOlderBuild.has(each) ||
                this.#besideOlderBuild.has(each) ||
                !this.#keepsListed(chat, each),
            ) && purged.size > 0,
          // An older build shows no marks, and its Trash can have the chat
          // from before one was written.
          missing:
            computer.usesTrash && messages.length > 0 ? messages : missing,
          what: `${computer.name} shows ${nameOf(chat)} without a message said in it`,
        });
      }
      const wrong =
        !computer.usesTrash &&
        deletionProblem({
          deletes: this.#deletes.get(chat) ?? [],
          dir: computer.chatDir(chat),
          isDeleted: computer.hasDeleted(chat),
          purged,
          unarchives: this.#unarchives,
        });
      if (wrong) {
        problems.push({
          isKnown:
            wrong.isKnown ||
            (wrong.endsAtLaunch === true && this.#trashed.has(chat)),
          missing: [],
          what: `${computer.name} ${wrong.what}: ${nameOf(chat)}`,
        });
      }
    }
    const [unremoved] = this.#computers.filter((each) => each.hasDeleted(chat));
    if (this.#troubles.has("removals") && unremoved) {
      problems.push({
        isKnown: this.#trashed.has(chat),
        missing: [],
        what: `${unremoved.name} still has ${nameOf(chat)}, which is deleted`,
      });
    }
    if (titles.size > 1) {
      problems.push({
        isKnown: this.#trashed.has(chat),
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

  /** What is wrong with a chat removed for good: something in it no delete had read, or a trace of it left. */
  #problemsOfRemoved(chat: ChatId): Problem[] {
    const problems: Problem[] = [];
    const unread = unreadOfGone({
      archived: this.#archived.get(chat) ?? [],
      deletes: this.#deletes.get(chat) ?? [],
      keeps: this.#keeps.get(chat) ?? new Set(),
    });
    if (unread.length > 0) {
      const inOlderBuild = new Set(
        this.#computers
          .filter(({ usesTrash }) => usesTrash)
          .flatMap(({ layout, trashDir }) =>
            [layout.removedDir, trashDir].flatMap((dir) => [
              ...readsIn(path.join(dir, chat)),
            ]),
          ),
      );
      problems.push({
        // A build that deletes by the Trash moves aside a chat that is gone
        // from the workspace folder, and what was said in it there with it.
        // What a build with no local copy wrote can have the number of a
        // line the delete had read (`deletion-check.ts`), and so can the next
        // message or put back written there before that line is read.
        isKnown: unread.every(
          (each) =>
            inOlderBuild.has(each) ||
            this.#fromOlderBuild.has(each) ||
            this.#besideOlderBuild.has(each),
        ),
        missing: unread,
        what: `${nameOf(chat)} was removed with something no delete had read (${unread.join(", ")})`,
      });
    }
    const marking = this.#computers.filter(({ usesTrash }) => !usesTrash);
    const left = [
      ...this.#halves.map((half) => path.join(half, "chats")),
      ...marking.flatMap(({ layout, workFoldersDir }) => [
        layout.root,
        workFoldersDir,
      ]),
    ].flatMap((dir) =>
      fs.existsSync(dir)
        ? fs
            .readdirSync(dir, { encoding: "utf8", recursive: true })
            .filter((entry) => entry.includes(chat))
            .map((entry) => path.join(path.basename(path.dirname(dir)), entry))
        : [],
    );
    if (left.length > 0) {
      problems.push({
        missing: [],
        what: `${nameOf(chat)} was removed and has left ${left.join(", ")}`,
      });
    }
    return problems;
  }

  /**
   * Whether both computers read the same turns in the chat, each as its app
   * left it: ended as it wrote, cut off where it went without a word, and
   * under way where it is there still. A message said by an app that ended
   * before its turn began can have one more, cut off, first. A chat put back
   * from the Trash, or come back after it was removed, can have lost the end
   * of a log, so there only that both read the same.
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
    if (this.#trashed.has(chat) || this.#purged.has(chat)) {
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

  /** Whether something said in a chat keeps it listed until a delete has read it, as a reply does not. */
  #keepsListed(chat: ChatId, what: string): boolean {
    return this.#keeps.get(chat)?.has(what) ?? false;
  }

  /**
   * With nothing else under way, a delete is seen everywhere and undone, and
   * then, where the computers remove what is deleted, the chat is gone from
   * each of them.
   */
  async #deleteWhileQuiet(): Promise<void> {
    if (!this.#troubles.has("deletes")) {
      return;
    }
    const chat = this.#listedEverywhere();
    if (!chat) {
      return;
    }
    const onMarks = this.#computers.filter(({ usesTrash }) => !usesTrash);
    this.#tell("All is quiet");
    const one = this.#random.pick(onMarks);
    await this.#delete(one, [chat]);
    if (this.#troubles.has("removals")) {
      // Undo, before anything is removed, on a computer the other hears.
      await this.#putBackDeleted(one, [chat]);
      await this.#goQuiet();
    } else {
      await this.#goQuiet();
      if (onMarks.some((each) => each.lists(chat))) {
        this.#broke(`${nameOf(chat)} was deleted and is still on a computer`);
      }
      await this.#putBackDeleted(this.#random.pick(onMarks), [chat]);
      await this.#goQuiet();
    }
    if (!onMarks.every((each) => each.lists(chat))) {
      this.#broke(`${nameOf(chat)} was put back and is not on every computer`);
    }
    await this.#check();
  }

  /**
   * A computer deletes a chat, sends that, and is not seen for days: the
   * other removes the chat, and it is gone from the first as that returns.
   */
  async #goAwayWhileQuiet(): Promise<void> {
    const chat = this.#listedEverywhere();
    if (
      !chat ||
      !this.#troubles.has("deletes") ||
      !this.#troubles.has("removals") ||
      this.#computers.some(({ usesTrash }) => usesTrash)
    ) {
      return;
    }
    const away = this.#random.pick(this.#computers);
    const others = this.#computers.filter((each) => each !== away);
    this.#tell(`All is quiet, and ${away.name} is about to go away`);
    await this.#delete(away, [chat]);
    await this.#files.until(away.send());
    away.end();
    await this.#goQuiet(others);
    await this.#goQuiet(others);
    if (
      others.some((each) => each.has(chat)) ||
      // B has only its own half, so the other waits for A.
      this.#halves
        .slice(away.name === "A" ? -1 : 0)
        .some((half) => hasRecords(path.join(half, "chats", chat)))
    ) {
      this.#broke(
        `${nameOf(chat)} is still there days after ${away.name} deleted it and went`,
      );
    }
    this.#tell(`${away.name} returns`);
    await this.#goQuiet();
    if (away.has(chat)) {
      this.#broke(`${away.name} returned with ${nameOf(chat)}, which stays`);
    }
    await this.#check();
  }

  #listedEverywhere(): ChatId | undefined {
    return [...this.#started].find((each) =>
      this.#computers.every((computer) => computer.lists(each)),
    );
  }

  /** The same for one moved to the Trash by a computer that deletes so. */
  async #trashWhileQuiet(): Promise<void> {
    const computer = this.#computers.find(({ usesTrash }) => usesTrash);
    const chat = [...this.#started].find((each) =>
      this.#computers.every((there) => there.has(each)),
    );
    if (
      !computer ||
      !chat ||
      computer.isInTrash(chat) ||
      // One that came back from a purge stays, whatever the folder lists.
      this.#purged.has(chat)
    ) {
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
    return this.#halves
      .flatMap((half) => filesUnder(path.join(half, "chats")))
      .filter((file) => !path.basename(file).startsWith("."));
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

/** The messages, titles, deletes and put backs in a chat's files. */
function saidIn(chatDir: string): Set<string> {
  return new Set([
    ...marksIn(chatDir),
    ...filesUnder(chatDir)
      .filter((file) => file.endsWith(".jsonl"))
      .flatMap(recordsIn)
      .flatMap(({ message, value }) => [
        message?.id,
        typeof value === "object" ? value.text : undefined,
      ])
      .filter((each) => each !== undefined),
  ]);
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

/** Whether what was noted of a chat is a delete or a put back, as `marksIn` names it, and no message. */
function isMark(noted: string): boolean {
  return /^(?:delete|putBack) by /.test(noted);
}
