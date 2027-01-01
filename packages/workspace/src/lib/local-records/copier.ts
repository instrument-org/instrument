import {
  tallyWrites,
  WRITES_EVERY_MS,
} from "@instrument-org/shared/tally-writes";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import ms from "ms";
import { sum } from "radashi";

import { workspaceHasOtherDevice } from "../records/device-file";
import { type DeviceId, DeviceIdSchema } from "../records/device-id";
import { parseRecordFileName } from "../records/file-names";
import {
  removeOldTaskRecords,
  upgradeLeftoversDir,
} from "../upgrade-leftovers";
import { isPurgedFile } from "../purged-chats";
import { keptByNameOnly, placeholderOf } from "../workspace-files";
import { syncedFileName } from "../synced-store/synced-record";
import { chatKinds, chatsLayout, finishPutBackAsides } from "./chat-files";
import {
  type CopierCall,
  type CopierChannel,
  type CopierStart,
  type CopyStatus,
  type FromCopier,
  type Removed,
  type ToCopier,
} from "./copier-protocol";
import { FolderGate, FolderHeldUpError } from "./folder-gate";
import { type SplitFolder, splitFoldersOf } from "./split-folders";
import { DEVICES_KINDS, kindOfDomain } from "./device-files";
import { HeldChats } from "./held-chats";
import { localRecordsLayout } from "./local-layout";
import { isArrivingWords } from "../records/arriving-words";
import {
  type CopiedKind,
  type CopyWrite,
  namesIn,
  RecordsCopy,
  type RecordsCopyOptions,
  removeUnfinishedCopies,
  type WorkQueue,
} from "./records-copy";
import { watchGroups } from "./watch-groups";
import {
  rowsInDatabase,
  rowsInMemory,
  rowsUnder,
  type SentPosition,
  type TakenInFile,
} from "./sent-positions";

/**
 * The copier: the program that keeps the local copy of a workspace's records
 * and the workspace folder in step, in a process of its own
 * (`copier-main.ts`), so nothing the main process does waits on the
 * workspace folder. It runs two copies through one gate: the devices folder
 * (the synced stores and the activity log) and the chats.
 *
 * It looks at the workspace folder when it starts, when a watch there says
 * a chat or a device's file changed (only that chat), when main asks (a
 * window came forward), and for what a watch missed every five minutes, or
 * every minute while another device uses the workspace, whether a window is
 * in front or not. It sends a chat or a device's file once a watch on the
 * local copy says it changed, however main wrote it, and every 30 seconds
 * whatever a watch missed. A file the sync service keeps by name only is
 * asked for, never read, and taken in once it is here; one whose download
 * failed is looked at again every 15 seconds, since nothing says when a
 * download the service finished late lands. A folder another device made can
 * arrive by name only too, and its listing is asked for the same way.
 *
 * While the workspace folder is missing, or has lost the workspace's record
 * (`workspace.json`), nothing is sent and no folder is made in its place;
 * the copier looks for it every 15 seconds, and what waits goes out once it
 * is back.
 *
 * While `chats/` or `devices/` may still be on its way from another computer
 * (`foldersMayArriveUntil`), the copier doesn't make it: what goes in it
 * waits in the local copy, and the copier looks for it every 15 seconds.
 *
 * Where a sync service split the workspace folder in two
 * (`split-folders.ts`), each other half has copies of its own here, into the
 * same local copy: read, and sent this device's own files, as the plain one
 * is, and never moved or removed.
 *
 * Once its first look is done, it removes the task records a 1.x upgrade set
 * aside in the machine folder, once they are four weeks old
 * (`upgrade-leftovers.ts`).
 */

export interface CopierOptions {
  /** Opens the workspace's own `workspace.db` in this process, tried again until it opens; none keeps the rows in memory. */
  database?: () => DatabaseSync;
  /** How long to wait before opening the database again, one after another; for tests. */
  databaseRetryMs?: readonly number[];
  /** Downloads a file kept by name only; by the start's `downloader` or a read by default. */
  download?: (file: string) => Promise<void>;
  /** Brings down the listing of a folder kept by name only; by the start's `downloader` or a listing by default. */
  downloadListing?: (dir: string) => Promise<void>;
  isKeptByNameOnly?: (file: string, stats: fs.Stats) => boolean;
  /** How often the whole workspace folder is looked at for what a watch missed. */
  lookEveryMs?: number;
  /** How often the local copy is gone over for this device's files not yet sent. */
  passEveryMs?: number;
  onError?: (error: unknown) => void;
  sendDelayMs?: number;
  /** How long a file written once goes unchanged before it is sent. */
  steadyMs?: number;
  /** Whether to watch the workspace folder and the local copy; off in tests that look by hand. */
  watch?: boolean;
}

const LOOK_EVERY_MS = ms("5 minutes");
/** How often the whole workspace folder is looked at while another device uses it. */
const LOOK_SHARED_EVERY_MS = ms("1 minute");
/** How often a file whose download failed is looked at again, until it is here. */
const RECHECK_EVERY_MS = ms("15 seconds");
/** How often the local copy is gone over for this device's files not yet sent. */
const PASS_EVERY_MS = ms("30 seconds");
/** A look main asks for comes at most this often. */
const ASKED_LOOK_MS = ms("10 seconds");
const STATUS_EVERY_MS = ms("1 second");
/** How long a look for `chats/` and `devices/` waits on the workspace folder. */
const FOLDERS_LOOK_MS = ms("10 seconds");
/** How many downloads of other devices' files are asked for at once: each costs a request and a stat a second. */
const DOWNLOADS_AT_ONCE = 8;
/** How long a download is waited for before it is asked for again at a later look. */
const DOWNLOAD_WAIT_MS = ms("50 seconds");
const DOWNLOAD_POLL_MS = ms("500 milliseconds");
/**
 * How long what only the workspace folder had of a chat trashed here is
 * kept for its Put Back: past the time Undo or a person puts a chat back,
 * since nothing tells the app when the Trash is emptied.
 */
const TRASHED_KEPT_MS = ms("30 days");
/**
 * How long after a chat's trash here began its local copy may still be on
 * its way to the Trash. A chat still in the local copy past that never went,
 * and is copied again.
 */
const TRASHING_MS = ms("1 hour");
/** How many times in a row taking a trashed chat out of the folder fails before Storage lists it. */
const REMOVALS_FAILED = 3;

export interface Copier {
  readonly chats: RecordsCopy;
  readonly devices: RecordsCopy;
  close(): void;
  /** Looks at the whole workspace folder, as it does on its own by the clock; for tests. */
  look(): Promise<void>;
  /** Answers once the status said is what it is now; for tests. */
  status(): Promise<CopyStatus>;
}

export function runCopier(
  start: CopierStart,
  channel: CopierChannel<ToCopier, FromCopier>,
  options: CopierOptions = {},
): Copier {
  const device: DeviceId = DeviceIdSchema.parse(start.device);
  const local = localRecordsLayout(start.machineDir);
  const folderDevices = path.join(start.folderDataDir, "devices");
  const folderChats = path.join(start.folderDataDir, "chats");
  const workspaceRecord = path.join(start.folderDataDir, "workspace.json");
  const onError = options.onError ?? (() => undefined);
  try {
    removeUnfinishedCopies(local.devicesDir);
    removeUnfinishedCopies(local.chatsDir);
  } catch (error) {
    // They only take up space, and the next start tries again.
    onError(error);
  }
  const rows = options.database
    ? rowsInDatabase(options.database, onError, options.databaseRetryMs)
    : {
        close: () => undefined,
        positions: rowsInMemory<SentPosition>(),
        ready: Promise.resolve(),
        takenIn: rowsInMemory<TakenInFile>(),
      };
  /** Whether the rows are read: until then the copier neither sends nor takes in, so nothing reads them as empty. */
  let rowsRead = false;
  const gate = new FolderGate();
  /** Whether `chats/` or `devices/` isn't in the workspace folder yet and may still arrive. */
  let foldersMayArrive = Date.now() < (start.foldersMayArriveUntil ?? 0);
  const folderMayArrive = () => foldersMayArrive;
  const isKept =
    options.isKeptByNameOnly ??
    ((_file: string, stats: fs.Stats) => keptByNameOnly(stats));
  const { downloader } = start;
  const download =
    options.download ??
    (downloader
      ? requestDownload((file) => run(downloader, ["download", file]), isKept)
      : async (file: string) => {
          await fs.promises.readFile(file);
        });
  const downloadListing =
    options.downloadListing ??
    (downloader
      ? async (dir: string) => {
          await run(downloader, ["list", dir], { timeout: DOWNLOAD_WAIT_MS });
        }
      : undefined);

  /** Chats a file of which could not be copied, with why, until a look at the chat goes through. */
  const failed = new Map<string, string>();
  const chatOf = (file: string | undefined) => file?.split("/")[0];

  const writes = tallyWrites();
  const noteWrite = ({ bytes, kind, why }: CopyWrite) => {
    writes.add(`${why} ${kind}`, bytes);
  };
  /** The other halves of a workspace folder a sync service split, each with its copies, by name. */
  const halves = new Map<
    string,
    { chats?: RecordsCopy; devices?: RecordsCopy; stop: () => void }
  >();
  const allDevices = () => [
    devices,
    ...[...halves.values()].flatMap((half) => half.devices ?? []),
  ];
  const allChats = () => [
    chats,
    ...[...halves.values()].flatMap((half) => half.chats ?? []),
  ];
  /** When the newest version of a file taken in from any of `copies` but `own` was written. */
  const newestIn = (
    copies: () => RecordsCopy[],
    own: () => RecordsCopy | undefined,
    file: string,
  ) => {
    const times = copies().flatMap((copy) =>
      copy === own() ? [] : (copy.takenInAt(file) ?? []),
    );
    return times.length > 0 ? Math.max(...times) : undefined;
  };
  const devicesQueue: WorkQueue = { tail: Promise.resolve() };
  const devicesCopyOf = (
    from: Pick<
      RecordsCopyOptions,
      "folderDir" | "folderMayArrive" | "workspaceRecord"
    >,
    rowPrefix = "",
  ) => {
    const copy: RecordsCopy = new RecordsCopy({
      ...from,
      device,
      download,
      downloadListing,
      downloadsAtOnce: DOWNLOADS_AT_ONCE,
      gate,
      isKeptByNameOnly: isKept,
      kinds: DEVICES_KINDS,
      localDir: local.devicesDir,
      onError,
      onWrote: noteWrite,
      positions: rowsUnder(rows.positions, rowPrefix),
      queue: devicesQueue,
      sendDelayMs: options.sendDelayMs,
      steadyMs: options.steadyMs,
      takenIn: rowsUnder(rows.takenIn, rowPrefix),
      takenInElsewhere: (file) => newestIn(allDevices, () => copy, file),
    });
    return copy;
  };
  const devices = devicesCopyOf({
    folderDir: folderDevices,
    folderMayArrive,
    workspaceRecord,
  });
  /** Every chat arriving since none were, those that came between two statuses too. */
  const arrivingSeen = new Set<string>();
  const heldChats = new HeldChats(local);
  const chatLayout = chatsLayout({
    arrivingDir: local.arrivingDir,
    chatsDir: local.chatsDir,
    // A computer that removes a chat sends its purge first.
    goneFromFolder: async () => {
      await Promise.all(
        allDevices().map((copy) => copy.takeIn([kindOfDomain("purged")])),
      );
      await heldChats.read();
    },
    isHeld: (chat) => heldChats.isHeld(chat),
    staysHere: (chat) => heldChats.staysHere(chat),
    onLookedAt: (chat, behind) => {
      if (!behind) {
        failed.delete(chat);
      }
    },
    onPlaced: (chat) => {
      arrivingSeen.add(chat);
    },
    removingDir: local.removingDir,
    trashedDir: local.trashedDir,
  });
  const chatsQueue: WorkQueue = { tail: Promise.resolve() };
  /** Whether this device wrote some of a chat, so the chat's pictures are its to send to every half. */
  const isWrittenHere = async (chat: string) =>
    ((await namesIn(chats.localPath(chat))) ?? []).some(
      (name) => parseRecordFileName(name)?.device === device,
    );
  const chatsCopyOf = (
    from: Pick<
      RecordsCopyOptions,
      "folderDir" | "folderMayArrive" | "workspaceRecord"
    >,
    rowPrefix = "chats/",
  ) => {
    const copy: RecordsCopy = new RecordsCopy({
      ...from,
      device,
      download,
      downloadListing,
      downloadsAtOnce: DOWNLOADS_AT_ONCE,
      gate,
      isKeptByNameOnly: isKept,
      kinds: chatKinds(device),
      layout: {
        ...chatLayout,
        isElsewhere: async (chat) => {
          for (const other of allChats()) {
            if (other !== copy && (await other.mayHave(chat))) {
              return true;
            }
          }
          return false;
        },
        sendsOnceIn: async (chat) => halves.size === 0 || isWrittenHere(chat),
      },
      localDir: local.chatsDir,
      onError: (error, file) => {
        const chat = chatOf(file);
        if (chat) {
          failed.set(
            chat,
            error instanceof Error ? error.message : String(error),
          );
        }
        onError(error);
      },
      onWrote: noteWrite,
      positions: rowsUnder(rows.positions, rowPrefix),
      queue: chatsQueue,
      sendDelayMs: options.sendDelayMs,
      steadyMs: options.steadyMs,
      takenIn: rowsUnder(rows.takenIn, rowPrefix),
      takenInElsewhere: (file) => newestIn(allChats, () => copy, file),
      removedDir: local.removedDir,
      trashedFromFolderDir: local.trashedFromFolderDir,
      unlistedDir: local.unlistedDir,
    });
    return copy;
  };
  const chats = chatsCopyOf({
    folderDir: folderChats,
    folderMayArrive,
    workspaceRecord,
  });
  const kindsById = new Map(DEVICES_KINDS.map((kind) => [kind.id, kind]));
  const kindOf = (id: string): CopiedKind => {
    const kind = kindsById.get(id);
    if (!kind) {
      throw new Error(`No kind of file is called ${id}`);
    }
    return kind;
  };

  /**
   * Names to the workspace the chats some computer purged that are held here
   * (`held-chats.ts`), by the purges as they are now.
   */
  const sayHeld = async ({ every = false } = {}) => {
    await heldChats.read();
    const held = await heldChats.toJudge({ every });
    if (held.length > 0 && !closed) {
      channel.send({ chats: held, t: "held" });
    }
  };

  /** Says to main what a copy took in. */
  const tellOf = (copies: { chats?: RecordsCopy; devices?: RecordsCopy }) => {
    const told = [
      copies.devices?.subscribe((files) => {
        channel.send({ files: [...files], t: "changed" });
        if ([...files].some(isPurgedFile)) {
          void sayHeld().catch(onError);
        }
      }),
      // Main's watch on the local copy can hear of a file late or never, and
      // passes over this device's own, so it is told of each.
      copies.chats?.subscribe((files) => {
        const records = [...files].filter(
          (file) => parseRecordFileName(path.basename(file)) !== undefined,
        );
        if (records.length > 0) {
          channel.send({ files: records, t: "chatFiles" });
        }
      }),
    ];
    return () => {
      for (const stop of told) {
        stop?.();
      }
    };
  };

  const watchDevicesIn = (copy: RecordsCopy, makes: boolean) =>
    watchGroups(
      copy.folderDir,
      (groups) => {
        if (rowsRead && groups.size > 0) {
          void copy.takeIn(DEVICES_KINDS).catch(() => undefined);
        }
      },
      { makes },
    );
  const watchChatsIn = (copy: RecordsCopy, makes: boolean) =>
    watchGroups(
      copy.folderDir,
      (groups) => {
        for (const chat of rowsRead ? groups : []) {
          void copy.takeInGroup(chat).catch(() => undefined);
        }
      },
      { makes },
    );

  const addHalf = ({
    chatsDir,
    devicesDir,
    name,
    workspaceRecord: record,
  }: SplitFolder) => {
    const from = { workspaceRecord: record };
    const half = {
      chats:
        chatsDir === undefined
          ? undefined
          : chatsCopyOf(
              { ...from, folderDir: chatsDir },
              `${halfRows(name)}chats/`,
            ),
      devices:
        devicesDir === undefined
          ? undefined
          : devicesCopyOf(
              { ...from, folderDir: devicesDir },
              `${halfRows(name)}devices/`,
            ),
    };
    const stopTelling = tellOf(half);
    const stopWatching =
      (options.watch ?? true)
        ? [
            half.devices && watchDevicesIn(half.devices, false),
            half.chats && watchChatsIn(half.chats, false),
          ]
        : [];
    halves.set(name, {
      ...half,
      stop: () => {
        stopTelling();
        for (const stop of stopWatching) {
          stop?.();
        }
        half.devices?.close();
        half.chats?.close();
      },
    });
    onError(
      new Error(
        `The workspace folder is split: reading ${name} beside ${path.basename(start.folderDataDir)}`,
      ),
    );
  };

  /**
   * Finds the other halves of a split workspace folder. One gone since (put
   * together by hand) is forgotten, so what it had isn't read as removed.
   */
  const lookForHalves = async () => {
    const found = await gate
      .run(
        `${start.folderDataDir}/halves`,
        () => splitFoldersOf(start.folderDataDir),
        FOLDERS_LOOK_MS,
      )
      .catch(() => undefined);
    if (found === undefined || closed) {
      return;
    }
    for (const [name, half] of halves) {
      if (!found.some((each) => each.name === name)) {
        half.stop();
        halves.delete(name);
        rows.positions.deleteUnder(halfRows(name));
        rows.takenIn.deleteUnder(halfRows(name));
      }
    }
    for (const each of found) {
      if (!halves.has(each.name)) {
        addHalf(each);
      }
    }
  };

  const stops: (() => void)[] = [];
  /** Watches the workspace folder's `devices/` and `chats/`, making each where it isn't there and the workspace's record is. */
  const watchFolders = () => {
    if (closed || !(options.watch ?? true)) {
      return;
    }
    const makes = [workspaceRecord, placeholderOf(workspaceRecord)].some(
      (file) => fs.existsSync(file),
    );
    stops.push(watchDevicesIn(devices, makes), watchChatsIn(chats, makes));
  };
  /** Ends the wait for `chats/` and `devices/` once both are here, or it has lasted its time, and watches them. */
  const lookForFolders = async () => {
    if (!foldersMayArrive) {
      return;
    }
    const areHere = await gate
      .run(
        start.folderDataDir,
        async () => {
          const found = await Promise.all(
            [folderDevices, folderChats].map((dir) =>
              fs.promises.stat(dir).catch(() => undefined),
            ),
          );
          return found.every((stats) => stats?.isDirectory());
        },
        FOLDERS_LOOK_MS,
      )
      .catch(() => false);
    // Asked again: another look may have ended the wait meanwhile.
    if (
      folderMayArrive() &&
      (areHere || Date.now() >= (start.foldersMayArriveUntil ?? 0))
    ) {
      foldersMayArrive = false;
      watchFolders();
    }
  };

  let closed = false;
  /** The first look and what follows it, once they are done. */
  let started: Promise<void> = Promise.resolve();
  let lookedOnce = false;
  let lastLook = 0;
  /** Whether another device uses the workspace, which stays so once seen. */
  let otherDevice = false;
  const lookForOtherDevice = async () => {
    otherDevice ||= await workspaceHasOtherDevice({
      device,
      devicesDir: local.devicesDir,
    }).catch(() => false);
  };
  /** Whether a look finished since `syncedAt` was last stamped. */
  let lookedSinceSynced = false;
  /** How many looks through the whole folder are running. */
  let looks = 0;
  /** Keeps a chat in every half: one that has it is read, and where none has it each is sent it whole. */
  const keepHere = async (chat: string) => {
    let isKeptInAll = true;
    for (const copy of allChats()) {
      isKeptInAll = (await copy.keepHere(chat)) && isKeptInAll;
    }
    return isKeptInAll;
  };
  const putBackWaiting = async () => {
    for (const copy of allChats()) {
      await copy.putBackWaiting();
    }
  };
  const lookAtAll = async () => {
    lastLook = Date.now();
    looks += 1;
    try {
      await lookForFolders();
      await lookForHalves();
      await removeTrashed();
      await putBackWaiting();
      await Promise.all([
        ...allDevices().map((copy) => copy.takeIn(DEVICES_KINDS)),
        ...allChats().map((copy) => copy.takeIn(chatKinds(device))),
      ]);
    } finally {
      looks -= 1;
    }
    await sayHeld({ every: true });
    lookedSinceSynced = true;
  };

  /** Times in a row each trashed chat's removal from the folder failed. */
  const removalsFailed = new Map<string, number>();

  /** Drops what was kept of each chat trashed here, once it has been in the Trash past `TRASHED_KEPT_MS`. */
  const forgetOldKept = async () => {
    const keptDir = local.trashedFromFolderDir;
    for (const chat of await fs.promises.readdir(keptDir).catch(() => [])) {
      const dir = path.join(keptDir, chat);
      const stats = await fs.promises.stat(dir).catch(() => undefined);
      if (
        stats &&
        Date.now() - stats.mtimeMs > TRASHED_KEPT_MS &&
        !fs.existsSync(path.join(local.chatsDir, chat))
      ) {
        await fs.promises.rm(dir, { force: true, recursive: true });
      }
    }
  };

  /**
   * Takes out of the workspace folder each chat with a note whose local
   * copy is gone; answers whether one stays there, waiting on a download.
   * What was taken in of the chat after its local copy went, its folder in
   * `arriving/`, is kept with what the removal keeps, for Put Back. A chat
   * whose local copy never went to the Trash (`TRASHING_MS`) loses its note
   * instead.
   */
  const removeTrashed = async (): Promise<boolean> => {
    await chats.finishInterruptedMoves();
    await forgetOldKept();
    let waiting = false;
    for (const chat of await fs.promises
      .readdir(local.trashedDir)
      .catch(() => [])) {
      const note = path.join(local.trashedDir, chat);
      if (fs.existsSync(path.join(local.chatsDir, chat))) {
        const noted = await fs.promises.stat(note).catch(() => undefined);
        if (noted && Date.now() - noted.mtimeMs >= TRASHING_MS) {
          await fs.promises.rm(note, { force: true });
        }
        continue;
      }
      try {
        await chats.keepTakenInAfterTrash(
          chat,
          path.join(local.arrivingDir, chat),
        );
        let isOut = true;
        for (const copy of allChats()) {
          isOut = (await copy.removeGroup(chat)) && isOut;
        }
        if (!isOut) {
          waiting = true;
          continue;
        }
        await fs.promises.rm(note, { force: true });
        removalsFailed.delete(chat);
        failed.delete(chat);
      } catch (error) {
        if (!(error instanceof FolderHeldUpError)) {
          onError(error);
        }
        const times = (removalsFailed.get(chat) ?? 0) + 1;
        removalsFailed.set(chat, times);
        if (times >= REMOVALS_FAILED) {
          failed.set(
            chat,
            error instanceof Error ? error.message : String(error),
          );
        }
        waiting = true;
      }
    }
    return waiting;
  };

  /** This device's own purges in the devices folder. */
  const ownPurges = path.posix.join(device, syncedFileName("purged"));

  /**
   * Takes a chat the host is removing for good out of the workspace folder, then
   * everything else the copier has of it but the local copy, which the
   * host removes. What this computer purged is sent before anything goes, so no
   * other computer finds the chat gone with nothing saying why.
   */
  const removeForGood = async (
    chat: string,
    toTrash: boolean,
  ): Promise<Removed> => {
    for (const copy of allDevices()) {
      await copy.sendChanged({ atOnce: true });
      if (!(await copy.isSent(ownPurges))) {
        return "later";
      }
    }
    await chats.finishInterruptedMoves();
    let removed: Removed = "gone";
    // The other halves first: one that can't be taken out yet, or has a line
    // not read here, leaves the chat in the plain folder.
    for (const copy of allChats().toReversed()) {
      removed = await copy.removeForGood(chat, { toTrash });
      if (removed !== "gone") {
        break;
      }
    }
    if (removed === "gone") {
      for (const dir of [
        local.arrivingDir,
        local.removedDir,
        local.trashedFromFolderDir,
        path.join(local.asidesDir, path.basename(local.chatsDir)),
        local.trashedDir,
      ]) {
        await fs.promises.rm(path.join(dir, chat), {
          force: true,
          recursive: true,
        });
      }
      failed.delete(chat);
      removalsFailed.delete(chat);
    }
    return removed;
  };

  const answer = async (call: CopierCall): Promise<unknown> => {
    switch (call.op) {
      case "ownReady":
        await devices.ownReady(call.file, call.waitMs);
        return undefined;
      case "takeIn":
        return Promise.all(
          allDevices().map((copy) => copy.takeIn(call.kinds.map(kindOf))),
        ).then((taken) => ({ behind: taken.some(({ behind }) => behind) }));
      case "takeInOwn":
        return devices.takeInOwn(kindOf(call.kind), call.waitMs);
      case "fetched":
        await Promise.all(allDevices().map((copy) => copy.fetched()));
        return undefined;
      case "flush":
        await within(
          Promise.all(
            [...allDevices(), ...allChats()].map((copy) =>
              copy.sendChanged({ atOnce: true }),
            ),
          ),
          call.waitMs,
        );
        return undefined;
      case "lookAt":
        await heldChats.read();
        await Promise.all(
          allChats().map((copy) => copy.takeInGroup(call.chat)),
        );
        return undefined;
      case "removeForGood":
        return removeForGood(call.chat, call.toTrash);
      case "settled":
        await started;
        // A chat whose removal waited on a download is taken out once it is here.
        for (let tries = 0; tries < 3; tries++) {
          const waiting = await removeTrashed();
          await putBackWaiting();
          await Promise.all(
            [...allDevices(), ...allChats()].map((copy) => copy.settled()),
          );
          if (!waiting) {
            break;
          }
        }
        return undefined;
    }
  };

  /**
   * A call answered once the rows are read, but for what a synced store
   * needs to open and look while they cannot be (workspace.db will not open
   * yet): its own file is seeded and fetched without them, and a look
   * before them is behind.
   */
  const answerInTurn = (call: CopierCall): Promise<unknown> => {
    if (call.op === "ownReady" || call.op === "fetched") {
      return answer(call);
    }
    if (call.op === "takeIn" && !rowsRead) {
      return Promise.resolve({ behind: true });
    }
    return rows.ready.then(() => answer(call));
  };

  channel.onMessage((message) => {
    if (closed) {
      return;
    }
    switch (message.t) {
      case "call":
        answerInTurn(message.call).then(
          (value) => {
            channel.send({ id: message.id, t: "answer", value });
          },
          (error: unknown) => {
            channel.send({
              error: error instanceof Error ? error.message : String(error),
              id: message.id,
              t: "answer",
            });
          },
        );
        break;
      case "judged":
        if (heldChats.judged(message.chat, message.stays)) {
          void rows.ready
            .then(() => keepHere(message.chat))
            .catch((error: unknown) => {
              onError(error);
              return false;
            })
            .then((isDone) => {
              if (!isDone) {
                heldChats.holdAgain(message.chat);
              }
            });
        }
        break;
      case "look":
        if (rowsRead && Date.now() - lastLook >= ASKED_LOOK_MS) {
          void lookAtAll().catch(onError);
        }
        break;
    }
  });

  stops.push(tellOf({ chats, devices }));
  if (!foldersMayArrive) {
    watchFolders();
  }
  if (options.watch ?? true) {
    stops.push(
      watchGroups(
        local.chatsDir,
        (groups) => {
          for (const chat of rowsRead ? groups : []) {
            for (const copy of allChats()) {
              void copy.sendGroup(chat).catch(() => undefined);
            }
          }
        },
        { passesOver: isArrivingWords },
      ),
      // Every write of this device's files in the local copy, a synced
      // store's, the activity log's or a whole file's, is sent from here:
      // no writer has to say it wrote.
      watchGroups(local.devicesDir, (groups) => {
        for (const group of rowsRead ? groups : []) {
          for (const copy of allDevices()) {
            void copy.sendGroup(group).catch(() => undefined);
          }
        }
      }),
    );
  }
  const looking = setInterval(() => {
    if (rowsRead) {
      void lookAtAll()
        .then(otherDevice ? undefined : lookForOtherDevice)
        .catch(onError);
    }
  }, options.lookEveryMs ?? LOOK_EVERY_MS);
  looking.unref();
  const lookingShared = setInterval(() => {
    if (rowsRead && otherDevice && Date.now() - lastLook >= ASKED_LOOK_MS) {
      void lookAtAll().catch(onError);
    }
  }, LOOK_SHARED_EVERY_MS);
  lookingShared.unref();
  const rechecking = setInterval(() => {
    if (rowsRead) {
      for (const copy of [...allDevices(), ...allChats()]) {
        void copy.takeInNotDownloaded().catch(onError);
      }
      if (chats.isFolderMissing || foldersMayArrive) {
        // Nothing watched says the folder is back, or here.
        void lookAtAll().catch(onError);
      }
    }
  }, RECHECK_EVERY_MS);
  rechecking.unref();
  // What a watch on the local copy missed, or a platform whose watch of a
  // folder and everything under it is not to be relied on.
  const passing = setInterval(() => {
    if (rowsRead) {
      void putBackWaiting().catch(onError);
      for (const copy of [...allDevices(), ...allChats()]) {
        void copy.sendChanged().catch(onError);
      }
      void sayHeld().catch(onError);
    }
  }, options.passEveryMs ?? PASS_EVERY_MS);
  passing.unref();

  let syncedAt: number | undefined;
  let matched = false;
  const statusNow = async (): Promise<CopyStatus> => {
    const waiting = [...allDevices(), ...allChats()].map(
      (copy) => copy.waiting,
    );
    // Chats with some file taken in, and those new here with every file
    // still downloading.
    const arriving = [
      ...new Set([
        ...(await fs.promises.readdir(local.arrivingDir).catch(() => [])),
        ...allChats()
          .flatMap((copy) => [...copy.downloadingGroups])
          .filter((chat) => !fs.existsSync(path.join(local.chatsDir, chat))),
      ]),
    ]
      // One held is not on its way to the lists.
      .filter((chat) => !heldChats.isHeld(chat))
      .toSorted();
    for (const chat of arriving) {
      arrivingSeen.add(chat);
    }
    const unlisted: string[] = await fs.promises
      .readdir(local.unlistedDir)
      // oxlint-disable-next-line studio/no-read-error-as-missing -- only counted, for the status Settings shows
      .catch(() => []);
    const downloads = sum(waiting, (each) => each.downloads);
    const toSend = sum(waiting, (each) => each.toSend);
    const matchesNow =
      lookedOnce &&
      !gate.isShut &&
      !chats.isFolderMissing &&
      !foldersMayArrive &&
      unlisted.length === 0 &&
      arriving.length === 0 &&
      downloads === 0 &&
      toSend === 0;
    if (matchesNow && (!matched || lookedSinceSynced)) {
      syncedAt = Date.now();
      lookedSinceSynced = false;
    }
    matched = matchesNow;
    return {
      arriving,
      arrivingTotal: arrivingSeen.size,
      downloads,
      failed: [
        ...[...failed].filter(([chat]) => !unlisted.includes(chat)),
        ...unlisted
          .toSorted()
          .map((chat) => [chat, "Missing from the workspace folder"] as const),
      ].map(([chat, error]) => ({ chat, error })),
      folderMissing: chats.isFolderMissing,
      heldUp: gate.isShut,
      lookedOnce,
      ...(syncedAt !== undefined && { syncedAt }),
      toSend,
    };
  };
  let said = "";
  const sayStatus = async () => {
    const status = await statusNow();
    const text = JSON.stringify(status);
    if (text !== said && !closed) {
      said = text;
      channel.send({ status, t: "status" });
    }
    // A look between two chats has none in `arriving` and more to come.
    if (status.arriving.length === 0 && lookedOnce && looks === 0) {
      arrivingSeen.clear();
    }
  };
  const statusTimer = setInterval(() => {
    void sayStatus().catch(onError);
  }, STATUS_EVERY_MS);
  statusTimer.unref();
  const writesTimer = setInterval(() => {
    const message = writes.take();
    if (message !== undefined && !closed) {
      channel.send({ message, t: "note" });
    }
  }, WRITES_EVERY_MS);
  writesTimer.unref();

  started = rows.ready
    .then(async () => {
      rowsRead = true;
      // What a put back the app ended in the middle of moved aside; the
      // chat, in the local copy again, loses the note that put back left.
      for (const chat of await finishPutBackAsides(local.chatsDir)) {
        await fs.promises.rm(path.join(local.trashedDir, chat), {
          force: true,
        });
      }
      await heldChats.read();
      await lookForHalves();
      await removeTrashed();
      await putBackWaiting();
    })
    .then(async () => {
      lastLook = Date.now();
      await lookForFolders();
      await Promise.all(
        [...allDevices(), ...allChats()].map((copy) => copy.start()),
      );
      await sayHeld();
      await lookForOtherDevice();
      lookedOnce = true;
      await sayStatus();
      await removeOldTaskRecords(upgradeLeftoversDir(start.machineDir));
    })
    .catch(onError);

  return {
    chats,
    close: () => {
      closed = true;
      clearInterval(looking);
      clearInterval(lookingShared);
      clearInterval(rechecking);
      clearInterval(passing);
      clearInterval(statusTimer);
      clearInterval(writesTimer);
      for (const stop of stops) {
        stop();
      }
      for (const half of halves.values()) {
        half.stop();
      }
      devices.close();
      chats.close();
      rows.close();
    },
    devices,
    look: lookAtAll,
    status: async () => {
      await sayStatus();
      return statusNow();
    },
  };
}

/** What the rows of another half of a split folder begin with: no device's or chat's id has a colon. */
function halfRows(name: string): string {
  return `split:${name}/`;
}

const run = promisify(execFile);

/**
 * Downloads a file kept by name only without reading it: asks the sync
 * service for it with `request`, then waits for it to be here, a stat at a
 * time. One that came and changed again between two stats is by name only
 * at another size or time, and is requested again, since nothing else asks
 * for what it changed to. One not here in time is held up, and asked for
 * again by a later look.
 */
export function requestDownload(
  request: (file: string) => Promise<unknown>,
  isKept: (file: string, stats: fs.Stats) => boolean,
): (file: string) => Promise<void> {
  return async (file) => {
    await request(file);
    const until = Date.now() + DOWNLOAD_WAIT_MS;
    let requestedAt: fs.Stats | undefined;
    for (;;) {
      const stats = await fs.promises.stat(file).catch(() => undefined);
      const here = stats
        ? !isKept(file, stats)
        : !(await fs.promises.stat(placeholderOf(file)).catch(() => undefined));
      if (here) {
        return;
      }
      if (Date.now() >= until) {
        throw new FolderHeldUpError(file);
      }
      if (
        stats &&
        requestedAt &&
        (stats.size !== requestedAt.size ||
          stats.mtimeMs !== requestedAt.mtimeMs)
      ) {
        await request(file);
      }
      requestedAt = stats ?? requestedAt;
      await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_POLL_MS));
    }
  };
}

/** What `promise` answers within `waitMs`, or undefined past it. */
async function within<T>(
  promise: Promise<T>,
  waitMs: number,
): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, waitMs));
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
