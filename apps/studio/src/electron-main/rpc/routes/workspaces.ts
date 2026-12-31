import { recordPersonAction } from "@/electron-main/lib/actions";
import { revokeSession } from "@/electron-main/auth/client";
import { logger } from "@/electron-main/lib/electron-logger";
import {
  getUserDataDir,
  workspaceInAppData,
  workspaceKeysDir,
} from "@/electron-main/lib/get-workspace-folder";
import {
  choosePlacement,
  placeWorkspace,
} from "@/electron-main/lib/place-workspace";
import {
  canRelaunch,
  relaunchApp,
  restartNow,
} from "@/electron-main/lib/relaunch";
import {
  isArrivingWorkspace,
  reachPickedFolder,
  reachWorkspaceRecord,
} from "@/electron-main/lib/reach-workspace-record";
import {
  beginCloudWait,
  beginCloudWaitIn,
  cloudWaitedFor,
} from "@/electron-main/lib/cloud-wait";
import { refreshSetupFacts } from "@/electron-main/lib/setup-facts";
import {
  answerSetupByPlacing,
  answerSetupIn,
  isSetupUp,
  rereadSetupRecord,
} from "@/electron-main/lib/setup-state";
import { startWorkspace } from "@/electron-main/lib/start-workspace";
import { trashAndLocate } from "@/electron-main/lib/trash-journaled";
import { workspaceCloudService } from "@/electron-main/lib/workspace-cloud";
import {
  cloudServiceHere,
  iCloudDriveOffer,
  workspacePlaceConcern,
} from "@/electron-main/lib/workspace-folder-check";
import { CloudServiceSchema } from "@instrument-org/workspace/cloud-service";
import {
  getResolvedWorkspace,
  getWorkspaceRun,
  placeRun,
  waitForFolder,
} from "@/electron-main/lib/workspace-run";
import {
  createWorkspace,
  keysDirOf,
  listWorkspaces,
  registerStray,
  removeFolderIfEmpty,
  unregisterWorkspace,
  whyNotDeletable,
} from "@/electron-main/lib/workspace-management";
import {
  checkFolderPick,
  checkMoveTarget,
  FolderPickSchema,
  MoveVerdictSchema,
  NotMovableSchema,
  requestWorkspaceMove,
} from "@/electron-main/lib/workspace-move";
import {
  chatsOnThisComputer,
  DEFAULT_WORKSPACE_ID,
  hasWorkspaceIdentity,
  machineDirOwnedBy,
  readRegistry,
  readWorkspaceIdentity,
  registerWorkspaceFolder,
  updateRegistry,
  WorkspaceColorSchema,
  WorkspaceIdentitySchema,
  workspaceMachineDirOf,
  samePath,
  instrumentFolderUnchosen,
  isDirectorySync,
  removeIfEmptySync,
} from "@instrument-org/workspace/launch";
import { LostReasonSchema } from "@/shared/setup";
import { FolderRefusalSchema } from "@/shared/workspace-folder-refusal";
import { base, devOnly } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { liveRead } from "@instrument-org/workspace/rpc";
import { isDeveloperMode } from "@/electron-main/stores/workspace/preferences";
import {
  platformApiBaseUrl,
  platformApiOrigin,
} from "@/electron-main/platform-api/base-url";
import { readBearerTokensIn } from "@/electron-main/stores/workspace/session";
import { isStillSyncing } from "@/electron-main/lib/workspace-refusal";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { HOME_FOLDERS } from "@instrument-org/shared";
import { app, shell } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { homeFolder, testCopy } from "@instrument-org/workspace/test-copy";

const execFileAsync = promisify(execFile);

/**
 * How much a workspace takes on disk, from `du`, which walks a large default
 * workspace in well under a second where a stat per file in Node does not.
 * Null where there is no `du` (Windows) or it takes too long.
 */
async function sizeOnDisk(dir: string): Promise<null | number> {
  if (process.platform === "win32") {
    return null;
  }
  try {
    const { stdout } = await execFileAsync("du", ["-sk", dir], {
      timeout: 10_000,
    });
    const kilobytes = Number.parseInt(stdout, 10);
    return Number.isFinite(kilobytes) ? kilobytes * 1024 : null;
  } catch {
    return null;
  }
}

const WorkspaceRowSchema = z.object({
  /** Why Delete is unavailable, or null when it is offered. */
  deleteBlockedBy: z.string().nullable(),
  id: z.string(),
  identity: WorkspaceIdentitySchema,
  isDefault: z.boolean(),
  /** Whether its folder is there to read; an unreachable one stays listed. */
  isReachable: z.boolean(),
  isRegistered: z.boolean(),
  isResolved: z.boolean(),
  lastOpenedAt: z.number().nullable(),
  path: z.string(),
});

/**
 * Which workspace this window shows, for the window bar's name and stripe.
 * Before setup places it, the one it will be, with no folder to name it.
 */
const current = base
  .output(
    z.object({
      color: WorkspaceColorSchema,
      id: z.string(),
      isDefault: z.boolean(),
      name: z.string(),
      pinned: z.boolean(),
    }),
  )
  .handler(() => {
    const run = getWorkspaceRun();
    const workspace =
      run.kind === "unplaced"
        ? {
            id: run.id,
            isDefault: run.id === DEFAULT_WORKSPACE_ID,
            path: undefined,
            pinned: false,
          }
        : run.workspace;
    const identity =
      workspace.path === undefined
        ? WorkspaceIdentitySchema.parse({})
        : readWorkspaceIdentity(workspace.path);
    return {
      color: identity.color,
      id: workspace.id,
      isDefault: workspace.isDefault,
      name: identity.name,
      pinned: workspace.pinned,
    };
  });

const list = devOnly
  .output(
    z.object({
      pinned: z.boolean(),
      workspaces: z.array(WorkspaceRowSchema),
    }),
  )
  .handler(() => {
    const resolved = getResolvedWorkspace();
    const listings = listWorkspaces({
      resolved,
      userDataDir: getUserDataDir(),
    });
    return {
      pinned: resolved.pinned,
      workspaces: listings.map((listing) => ({
        deleteBlockedBy: whyNotDeletable(listing, getUserDataDir()),
        id: listing.id,
        identity: listing.identity,
        isDefault: listing.isDefault,
        isReachable: listing.isReachable,
        isRegistered: listing.isRegistered,
        isResolved: listing.isResolved,
        lastOpenedAt: listing.lastOpenedAt,
        path: listing.path,
      })),
    };
  });

/**
 * How much each workspace takes on disk, by path. Its own call because a large
 * workspace takes `du` a while, and the menu that lists workspaces must not
 * wait on it.
 */
const sizes = devOnly
  .output(z.record(z.string(), z.number().nullable()))
  .handler(async () => {
    const listings = listWorkspaces({
      resolved: getResolvedWorkspace(),
      userDataDir: getUserDataDir(),
    });
    const measured = await Promise.all(
      listings.map(
        async (listing): Promise<[string, null | number]> => [
          listing.path,
          await sizeOnDisk(listing.path),
        ],
      ),
    );
    return Object.fromEntries(measured);
  });

const create = devOnly
  .input(
    z.object({
      color: WorkspaceColorSchema,
      copySignIns: z.boolean(),
      name: z.string().trim().min(1).max(60),
    }),
  )
  .output(z.object({ id: z.string() }))
  .handler(({ input }) => {
    const { id } = createWorkspace({
      color: input.color,
      copySignInsFrom: input.copySignIns ? workspaceKeysDir() : null,
      developerMode: isDeveloperMode(),
      name: input.name,
      userDataDir: getUserDataDir(),
    });
    recordPersonAction({
      did: "created",
      kind: "change",
      name: input.name,
      thing: "workspace",
    });
    return { id };
  });

const switchTo = devOnly
  .input(z.object({ id: z.string() }))
  .output(
    z.object({ outcome: z.enum(["canceled", "relaunching", "unsupported"]) }),
  )
  .handler(async ({ errors, input }) => {
    const resolved = getResolvedWorkspace();
    if (resolved.pinned) {
      throw errors.UNAUTHORIZED({
        message: "This instance is pinned to its workspace for this launch",
      });
    }
    const chosen = readRegistry(getUserDataDir()).workspaces.find(
      (w) => w.id === input.id,
    );
    if (!chosen) {
      throw errors.NOT_FOUND({ message: `No workspace "${input.id}"` });
    }
    const choose = () => {
      updateRegistry(getUserDataDir(), (registry) => ({
        ...registry,
        active: input.id,
      }));
      recordPersonAction({
        did: "opened",
        kind: "change",
        name: readWorkspaceIdentity(chosen.path).name,
        thing: "workspace",
      });
    };
    // A build that cannot restart itself opens the chosen workspace the next
    // time it is started by hand.
    if (!canRelaunch()) {
      choose();
      return { outcome: "unsupported" as const };
    }
    return { outcome: await relaunchApp({ beforeRestart: choose }) };
  });

const remove = devOnly
  .input(z.object({ path: z.string() }))
  .handler(async ({ errors, input }) => {
    const listings = listWorkspaces({
      resolved: getResolvedWorkspace(),
      userDataDir: getUserDataDir(),
    });
    const listing = listings.find((candidate) =>
      samePath(candidate.path, input.path),
    );
    if (!listing) {
      throw errors.NOT_FOUND({ message: "No such workspace" });
    }
    const blocked = whyNotDeletable(listing, getUserDataDir());
    if (blocked) {
      throw errors.UNAUTHORIZED({ message: blocked });
    }
    // The sign-ins are read before the folder goes, since the id that finds
    // them is in it, and ended only once it has: a workspace the Trash
    // refused stays listed, still signed in.
    const others = await Promise.all(
      listings
        .filter((other) => other !== listing)
        .map((other) => readBearerTokensIn(keysDirOf(getUserDataDir(), other))),
    );
    const tokens = await readBearerTokensIn(
      keysDirOf(getUserDataDir(), listing),
    );
    // Read before its `.instrument/` goes, since the id that says the
    // machine folder is its own is in it. Its keys and browser profiles go
    // to the Trash too. Of the folder itself only the app's part goes: what
    // else is in it is the person's (finished work, downloads), and the
    // folder is removed only once that leaves it empty. A folder that cannot
    // be reached is only taken off the list: nothing of it can be read to
    // say what is its own.
    const ownMachineDir = machineDirOwnedBy(getUserDataDir(), listing);
    if (listing.isReachable) {
      // Gone already from a folder still there, which the Trash refuses.
      const { dataDir } = workspaceLayout(listing.path);
      if (fs.existsSync(dataDir)) {
        await trashAndLocate(dataDir);
      }
      removeFolderIfEmpty(listing.path);
    }
    // The sign-ins go with the workspace, so the platform session behind
    // each ends too, on its own server, unless another workspace holds the
    // same one (a workspace made with the sign-in copied shares its
    // session), which would be signed out with it. A session kept under a
    // server's origin on both domains ends once.
    await Promise.all(
      Object.entries(tokens)
        .filter(
          ([origin, token], index, all) =>
            all.findIndex(([, first]) => first === token) === index &&
            others.every((held) => held[origin] !== token),
        )
        .map(([origin, token]) =>
          revokeSession(
            token,
            origin === platformApiOrigin() ? platformApiBaseUrl() : origin,
          ).catch((error: unknown) => {
            logger.warn("Could not end the deleted workspace's session", error);
          }),
        ),
    );
    if (ownMachineDir !== undefined) {
      // oxlint-disable-next-line no-restricted-properties -- the machine folder is in userData, which nothing syncs
      await shell.trashItem(ownMachineDir);
    }
    unregisterWorkspace({ dir: listing.path, userDataDir: getUserDataDir() });
    recordPersonAction({
      did: "removed",
      kind: "change",
      name: listing.identity.name,
      thing: "workspace",
    });
  });

const register = devOnly
  .input(z.object({ path: z.string() }))
  .handler(({ errors, input }) => {
    const registered = registerStray({
      dir: input.path,
      resolved: getResolvedWorkspace(),
      userDataDir: getUserDataDir(),
    });
    if (!registered) {
      throw errors.NOT_FOUND({ message: "Not an unlisted workspace" });
    }
  });

/**
 * A test copy's stand-in home folder (`INSTRUMENT_TEST_COPY`, as studio-drive
 * boots a scenario), or none. Setup offers its folders inside it and judges a
 * pick against it, so a folder there reads as the same folder in a real home
 * does.
 */
function setupHome() {
  return testCopy()?.folder ? homeFolder() : undefined;
}

/**
 * The folders setup offers. A test copy in its own folder offers them inside
 * its stand-in home, so pressing Continue never makes a folder in the
 * developer's own Documents.
 */
function setupFolders() {
  const home = setupHome();
  return {
    inDocuments: path.join(
      home === undefined
        ? app.getPath("documents")
        : path.join(home, "Documents"),
      HOME_FOLDERS.instrument,
    ),
    inHome: path.join(home ?? app.getPath("home"), HOME_FOLDERS.instrument),
  };
}

/**
 * The folders setup's folder step offers: one named for the build in
 * Documents first, and one in the home folder when Documents is refused.
 */
const offered = base
  .output(z.object({ inDocuments: z.string(), inHome: z.string() }))
  .handler(() => setupFolders());

/**
 * Whether setup's folder step offers iCloud Drive beside Documents, and the
 * folder it makes there (`iCloudDriveOffer`). A test copy looks in its
 * stand-in home.
 */
const iCloudDrive = base
  .output(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("documents-in-icloud") }),
      z.object({ kind: z.literal("off") }),
      z.object({ kind: z.literal("on"), path: z.string() }),
      z.object({ kind: z.literal("unavailable") }),
    ]),
  )
  .handler(() =>
    iCloudDriveOffer({
      home: setupHome() ?? app.getPath("home"),
      name: HOME_FOLDERS.instrument,
    }),
  );

/**
 * Where the person's Instrument folder is: still in the app's own data, or a
 * folder they picked; the cloud service that syncs it, if one does; and the
 * folder the picker suggests for it.
 */
const folder = base
  .output(
    z.object({
      cloudService: CloudServiceSchema.optional(),
      inAppData: z.boolean(),
      path: z.string(),
      /** Pinned at launch (`INSTRUMENT_WORKSPACE`, or a test copy skipping setup), which keeps it where it is. */
      pinned: z.boolean(),
      suggested: z.string(),
    }),
  )
  .handler(() => {
    const workspace = getResolvedWorkspace();
    const cloudService = workspaceCloudService();
    return {
      ...(cloudService && { cloudService }),
      inAppData: workspaceInAppData(),
      path: workspace.path,
      pinned: workspace.pinned,
      suggested: instrumentFolderUnchosen(),
    };
  });

/**
 * What a folder already has in it, for setup to say before it saves there:
 * its entries (file managers' own records aside), and the chats of the
 * Instrument folder it is, if it is one. Null where it isn't there or can't
 * be read.
 */
const summary = base
  .input(z.object({ path: z.string() }))
  .output(z.object({ chats: z.number(), items: z.number() }).nullable())
  .handler(({ input }) => {
    if (!path.isAbsolute(input.path)) {
      return null;
    }
    let names: string[];
    try {
      names = fs.readdirSync(input.path);
    } catch {
      return null;
    }
    return {
      // Never listed in the folder itself, which a sync engine may hold up.
      chats: chatsOnThisComputer(getUserDataDir(), input.path),
      items: names.filter(
        (name) => ![".DS_Store", "desktop.ini", "Thumbs.db"].includes(name),
      ).length,
    };
  });

/**
 * The workspace a picked folder is checked against: the one this process
 * runs, or one with no folder yet.
 */
function workspaceToPlace() {
  const run = getWorkspaceRun();
  return run.kind === "unplaced"
    ? { id: run.id, path: undefined, pinned: false }
    : run.workspace;
}

/**
 * Checks a folder the person picked as a place for the workspace, made first
 * with `create` (where macOS asks about Documents). `unmake` takes a folder
 * this made away again, still empty, for a caller that ends up not using it.
 */
function checkPicked({
  makeFirst,
  target,
}: {
  makeFirst: boolean | undefined;
  target: string;
}) {
  let made = false;
  if (makeFirst === true && path.isAbsolute(target)) {
    try {
      fs.mkdirSync(target);
      made = true;
    } catch {
      // Already there, or not makeable: the check says which.
    }
  }
  return {
    unmake: () => {
      if (made) {
        removeIfEmptySync(target);
      }
    },
    verdict: checkMoveTarget({
      target,
      home: setupHome(),
      userDataDir: getUserDataDir(),
      workspace: workspaceToPlace(),
    }),
  };
}

/**
 * Whether `dir`, picked in setup, is an Instrument folder still on its way
 * from a cloud service (`isArrivingWorkspace`), somewhere one can be. Asked
 * before `checkMoveTarget`, which writes in a folder to see that it can.
 */
async function isWorthWaitingFor(dir: string): Promise<boolean> {
  return (
    path.isAbsolute(dir) &&
    workspacePlaceConcern({ dir, userDataDir: getUserDataDir() })?.kind !==
      "refused" &&
    (await isArrivingWorkspace(dir))
  );
}

/**
 * The cloud service that may still bring another computer's Instrument
 * folder to `path`, where setup would make a new one, or null for a folder
 * nothing syncs or one that is a workspace already. A synced folder that
 * hasn't arrived looks the same as none, so setup asks the person which it
 * is before it makes one.
 */
const mayArrive = base
  .input(z.object({ path: z.string() }))
  .output(CloudServiceSchema.nullable())
  .handler(({ input }) =>
    getWorkspaceRun().kind === "unplaced" && canArriveAt(input.path)
      ? (cloudServiceHere(input.path) ?? null)
      : null,
  );

/** Whether `dir` has no workspace and could have one. */
function canArriveAt(dir: string): boolean {
  return (
    path.isAbsolute(dir) &&
    !hasWorkspaceIdentity(dir) &&
    workspacePlaceConcern({ dir, userDataDir: getUserDataDir() })?.kind !==
      "refused"
  );
}

/** What a folder the person picked would be to their Instrument folder (`checkMoveTarget`). */
const checkFolder = base
  .input(z.object({ path: z.string() }))
  .output(MoveVerdictSchema)
  .handler(({ input }) =>
    checkMoveTarget({
      target: input.path,
      home: setupHome(),
      userDataDir: getUserDataDir(),
      workspace: workspaceToPlace(),
    }),
  );

/**
 * Where a folder the person picked puts their Instrument folder
 * (`checkFolderPick`): in a folder named for the build inside it, unless it
 * already has that name or already is an Instrument folder. What the check
 * reads is brought onto this computer off the main thread first
 * (`reachPickedFolder`), so a folder in iCloud Drive another Mac made, or
 * one macOS asks about, never holds the window up; one that doesn't read
 * in time is refused as `unreachable`, and one macOS refused as
 * `unwritable`. In setup, one still arriving from a cloud service
 * (`isArrivingWorkspace`) is the Instrument folder it will be, for `place` to
 * wait for.
 */
const checkPick = base
  .input(z.object({ path: z.string() }))
  .output(FolderPickSchema)
  .handler(async ({ input }) => {
    const reached = await reachPickedFolder(
      input.path,
      HOME_FOLDERS.instrument,
    );
    if (reached.kind === "lost") {
      return {
        folder: {
          contents: "empty" as const,
          path: input.path,
          verdict: {
            kind: "refused" as const,
            reason:
              reached.reason === "denied"
                ? ("unwritable" as const)
                : ("unreachable" as const),
          },
        },
      };
    }
    if (getWorkspaceRun().kind === "unplaced") {
      for (const dir of [
        path.join(input.path, HOME_FOLDERS.instrument),
        input.path,
      ]) {
        if (await isWorthWaitingFor(dir)) {
          return {
            folder: {
              contents: "files" as const,
              path: dir,
              verdict: { kind: "workspace" as const, name: path.basename(dir) },
            },
          };
        }
      }
    }
    return checkFolderPick({
      name: HOME_FOLDERS.instrument,
      picked: input.path,
      home: setupHome(),
      userDataDir: getUserDataDir(),
      workspace: workspaceToPlace(),
    });
  });

/**
 * Reads the record of the folder the launch couldn't open, for setup's
 * folder step: downloads it where a cloud service keeps it, and answers
 * whether it can be opened now (then `place` opens it) or why not, with
 * whether the folder itself is there. One still not arrived in a synced
 * folder is `syncing` until it is here.
 */
const reachLost = base
  .output(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("ready") }),
      z.object({
        isFolderHere: z.boolean(),
        kind: z.literal("lost"),
        reason: LostReasonSchema,
      }),
    ]),
  )
  .handler(async ({ errors }) => {
    const run = getWorkspaceRun();
    // Placed once its record was reached, and its start failed: `place`
    // starts it again.
    if (run.kind === "placed") {
      return { kind: "ready" as const };
    }
    if (run.kind !== "unplaced" || run.lost === undefined) {
      throw errors.NOT_FOUND({ message: "No folder went missing" });
    }
    const reached = isStillSyncing(run.lost.path)
      ? { kind: "lost" as const, reason: "syncing" as const }
      : await reachWorkspaceRecord(run.lost.path);
    if (reached.kind === "lost") {
      logger.warn(
        `Still can't open ${run.lost.path}: ${reached.reason}${reached.code ? ` (${reached.code})` : ""}`,
      );
      return {
        isFolderHere: fs.existsSync(run.lost.path),
        kind: "lost" as const,
        reason: reached.reason,
      };
    }
    return { kind: "ready" as const };
  });

/**
 * Give an unplaced workspace its folder, from setup's folder step: the
 * folder the person picked or found, checked as a move to it would be, then
 * a new workspace made there or the one already there opened. One this
 * launch's local id can take as it is starts in this process, with no
 * restart, and the window loads again to show it; any other is registered
 * (re-pointing the entry of the same workspace on this computer, so its
 * sign-ins carry on) and opened by a restart (`choosePlacement`), with setup
 * answered there. A placed workspace whose start failed is started again.
 * A folder it can't take answers as `checkFolder` would.
 *
 * An Instrument folder still arriving from a cloud service answers `syncing`,
 * with nothing written in it, and setup waits for it as for one the launch
 * lost (`waitForFolder`). `openAnyway` makes a new workspace in it instead,
 * for a person who took its `.instrument/` out. With `waits`, the person
 * said another computer's will arrive there (`mayArrive`), and setup waits
 * for it the same way with nothing of it here yet.
 */
const place = base
  .input(
    z.object({
      create: z.boolean().optional(),
      openAnyway: z.boolean().optional(),
      path: z.string(),
      waits: z.boolean().optional(),
    }),
  )
  .output(
    z.union([
      NotMovableSchema,
      z.object({
        kind: z.enum(["on-next-launch", "placed", "relaunching", "syncing"]),
      }),
      z.object({ kind: z.literal("unreachable"), reason: LostReasonSchema }),
    ]),
  )
  .handler(async ({ errors, input }) => {
    const run = getWorkspaceRun();
    if (run.kind === "started") {
      throw errors.UNAUTHORIZED({ message: "The workspace has a folder" });
    }
    if (run.kind === "unplaced") {
      // Placing reads the folder's record and writes it again, so one that
      // is there and can't be read (still in the cloud, say) is never
      // placed: it would be written over with what nothing read.
      const hadRecord = hasWorkspaceIdentity(input.path);
      const reached = hadRecord
        ? await reachWorkspaceRecord(input.path)
        : undefined;
      if (reached?.kind === "lost") {
        return { kind: "unreachable" as const, reason: reached.reason };
      }
      if (input.openAnyway !== true && (await isWorthWaitingFor(input.path))) {
        waitForFolder({ path: input.path, reason: "syncing" });
        refreshSetupFacts();
        return { kind: "syncing" as const };
      }
      if (
        input.waits === true &&
        canArriveAt(input.path) &&
        cloudServiceHere(input.path) !== undefined
      ) {
        waitForFolder({
          isFromOtherComputer: true,
          path: input.path,
          reason: "syncing",
        });
        refreshSetupFacts();
        return { kind: "syncing" as const };
      }
      const picked = checkPicked({
        makeFirst: input.create,
        target: input.path,
      });
      // An `.instrument/` with no record in it is someone else's (`taken`)
      // anywhere but where setup waited for the record.
      const isOwnWithoutRecord =
        input.openAnyway === true &&
        picked.verdict.kind === "refused" &&
        picked.verdict.reason === "taken" &&
        isDirectorySync(workspaceLayout(input.path).dataDir);
      if (picked.verdict.kind === "refused" && !isOwnWithoutRecord) {
        picked.unmake();
        return picked.verdict;
      }
      const how = choosePlacement({
        dir: input.path,
        unplaced: run,
        userDataDir: getUserDataDir(),
      });
      if (how.kind === "restart") {
        const machineDir = workspaceMachineDirOf(getUserDataDir(), how.id);
        answerSetupIn(machineDir);
        if (hadRecord) {
          beginCloudWaitIn(machineDir);
        }
        // Nothing runs yet, so there is nothing to ask about or stop.
        return {
          kind: (await restartNow()) ? "relaunching" : "on-next-launch",
        };
      }
      placeRun(
        placeWorkspace({
          dir: input.path,
          log: logger,
          unplaced: run,
          userDataDir: getUserDataDir(),
        }),
      );
      // The record a launch with a folder reads, the machine-wide one taken in.
      rereadSetupRecord();
      if (!hadRecord && input.openAnyway === true) {
        // Made here, so the copier doesn't wait for another computer's
        // (`foldersMayArriveUntil`): this `.instrument/` never gets them.
        const { chatsDir, devicesDir } = workspaceLayout(input.path);
        for (const dir of [chatsDir, devicesDir]) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      // A new workspace has nothing of another computer's to wait for.
      if (hadRecord || input.openAnyway === true) {
        beginCloudWait();
      }
    }
    await startWorkspace();
    answerSetupByPlacing();
    refreshSetupFacts();
    return { kind: "placed" as const };
  });

/**
 * Move the Instrument folder to a folder the person picked: checked again,
 * recorded for the next launch, and the app restarted to make it with
 * nothing open (`workspace-move.ts`). A folder it cannot move to answers
 * as `checkFolder` would; a restart the person declines over running
 * agents records nothing. With `create`, a folder not there yet is made
 * first (the folder `checkPick` names inside a pick), and taken away again,
 * still empty, when nothing is recorded to move into it.
 */
const move = base
  .input(z.object({ create: z.boolean().optional(), path: z.string() }))
  .output(
    z.union([
      NotMovableSchema,
      z.object({
        kind: z.enum(["canceled", "on-next-launch", "relaunching"]),
      }),
    ]),
  )
  .handler(async ({ input }) => {
    const workspace = getResolvedWorkspace();
    const { unmake, verdict } = checkPicked({
      makeFirst: input.create,
      target: input.path,
    });
    if (verdict.kind !== "movable") {
      unmake();
      return verdict;
    }
    const request = () => {
      requestWorkspaceMove({
        target: input.path,
        userDataDir: getUserDataDir(),
        workspace,
      });
      recordPersonAction({
        did: "moved",
        kind: "change",
        name: readWorkspaceIdentity(workspace.path).name,
        thing: "workspace",
        to: input.path,
      });
      // A recorded move settles setup's folder step.
      refreshSetupFacts();
    };
    // A build that cannot restart itself makes the move the next time it is
    // started by hand.
    if (!canRelaunch()) {
      request();
      return { kind: "on-next-launch" as const };
    }
    const outcome = await relaunchApp({ beforeRestart: request });
    if (outcome === "canceled") {
      unmake();
    }
    return { kind: outcome };
  });

/**
 * Open the Instrument folder in a folder the person picked that already
 * holds one, in place of this one, which stays where it is: checked for a
 * place no workspace can be, registered and made the one to open, then the
 * app restarted. The same workspace as an entry on this computer whose own
 * folder no longer holds it re-points that entry, so its sign-ins carry on;
 * any other gets a local id of its own. A place the person is only warned
 * of was shown to them when they picked it (`checkFolder`), so it opens.
 * Opened from setup's folder step, the restart picks up after the folder.
 */
const open = base
  .input(z.object({ path: z.string() }))
  .output(
    z.union([
      z.object({
        outcome: z.enum([
          "canceled",
          "not-a-workspace",
          "relaunching",
          "unsupported",
        ]),
      }),
      z.object({ outcome: z.literal("refused"), reason: FolderRefusalSchema }),
    ]),
  )
  .handler(async ({ errors, input }) => {
    if (getResolvedWorkspace().pinned) {
      throw errors.UNAUTHORIZED({
        message: "This instance is pinned to its workspace for this launch",
      });
    }
    const concern = workspacePlaceConcern({
      dir: input.path,
      userDataDir: getUserDataDir(),
    });
    if (concern?.kind === "refused") {
      return { outcome: "refused" as const, reason: concern.reason };
    }
    const registered = registerWorkspaceFolder({
      dir: input.path,
      userDataDir: getUserDataDir(),
    });
    if (registered === undefined) {
      return { outcome: "not-a-workspace" as const };
    }
    const fromSetup = isSetupUp();
    const choose = () => {
      const machineDir = workspaceMachineDirOf(getUserDataDir(), registered.id);
      if (fromSetup) {
        answerSetupIn(machineDir);
      }
      if (registered.id !== getResolvedWorkspace().id) {
        beginCloudWaitIn(machineDir);
      }
      updateRegistry(getUserDataDir(), (registry) => ({
        ...registry,
        active: registered.id,
      }));
      recordPersonAction({
        did: "opened",
        kind: "change",
        name: readWorkspaceIdentity(input.path).name,
        thing: "workspace",
      });
    };
    if (!canRelaunch()) {
      choose();
      return { outcome: "unsupported" as const };
    }
    return { outcome: await relaunchApp({ beforeRestart: choose }) };
  });

const live = {
  /** The cloud service the lists still wait on for what other computers wrote (`cloud-wait.ts`), or null. */
  cloudWait: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("workspace.cloud-wait-changed", { signal }),
      ],
      read: () => cloudWaitedFor(),
    });
  }),
};

export const workspaces = {
  checkFolder,
  checkPick,
  create,
  current,
  folder,
  iCloudDrive,
  list,
  live,
  mayArrive,
  move,
  offered,
  open,
  place,
  reachLost,
  register,
  remove,
  sizes,
  summary,
  switch: switchTo,
};
