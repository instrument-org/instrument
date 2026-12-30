import {
  applyDraftOpsInMain,
  watchDrafts,
} from "@/electron-main/drafts/serve-drafts";
import { logger } from "@/electron-main/lib/electron-logger";
import {
  isSetupUp,
  setupStateKnown,
  setupStillAsks,
} from "@/electron-main/lib/setup-state";
import { changeProjectWells } from "@/electron-main/stores/workspace/kept-state";
import {
  listGettingStarted,
  whenGettingStartedListed,
} from "@/electron-main/windows/app-window";
import { type Draft, type DraftOp } from "@/shared/drafts";
import { projectWellCommand } from "@/shared/project-wells";
import {
  type DeviceId,
  DeviceIdSchema,
  readDeviceFile,
} from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import {
  mainDevicesFolder,
  mainStoreFolders,
} from "@/electron-main/lib/main-place";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { ulid } from "ulid";

import { GETTING_STARTED, type GettingStartedGroup } from "./content";
import { gettingStartedPagesDir, placeDemos } from "./demos";
import { groupsForPicks } from "./groups-for-picks";
import {
  type GettingStartedMade,
  gettingStartedMade,
  isGettingStartedMade,
  isOwedHere,
  recordGettingStartedMade,
  recordShownHere,
} from "./made-once";

/**
 * Getting started: a project every person gets once per workspace, with a
 * few named tab groups, each holding a new chat with a request typed in it
 * and not sent (`content.ts` has every word).
 *
 * Made once the copier has looked through the workspace folder and setup is
 * down: at launch for someone already using the app, quietly, with the
 * group up left up; and for someone new as setup finishes, with the window
 * coming up on the first group. Never twice in a workspace: the `onboarding`
 * store says it was made (`made-once.ts`), whatever became of the project,
 * its groups or its drafts since, and on whichever computer. Each other
 * computer using the workspace when it was made puts it in its own sidebar
 * once (`showHere`), since pins and tab groups are each computer's own.
 */

let place: undefined | { device: DeviceId };
/** Whether this launch began with setup never finished: someone new, whose window comes up on the first group. */
let isNew = false;
let store: Promise<SyncedStore> | undefined;
/** The work under way, one run after another, so two never make two sets. */
let running: Promise<void> = Promise.resolve();

/** `pages/` in the source tree, from the built main process in `out/main`. */
const UNPACKAGED_PAGES_DIR = path.resolve(
  import.meta.dirname,
  "../../src/electron-main/getting-started/pages",
);

/**
 * Starts watching for the moment to make Getting started, once the workspace
 * is up: after the copier's first look, so a workspace another computer
 * already made it in is read as made.
 */
export function startGettingStarted({
  device,
  records,
}: {
  device: DeviceId;
  records: { lookedOnce: () => Promise<void> };
}): void {
  place = { device };
  isNew = setupStillAsks();
  void records
    .lookedOnce()
    .then(() => setupStateKnown())
    .then(() => {
      makeWhenDue();
    });
}

/** Setup moved on or finished: Getting started is made once it is down. */
export function gettingStartedAfterSetup(): void {
  makeWhenDue();
}

/**
 * Setup's last page is up and its button only finishes: Getting started is
 * made now, so the window draws it behind setup before setup fades out
 * rather than while it does.
 */
export function gettingStartedOnLastPage(): void {
  makeWhenDue({ beforeFinish: true });
}

/** How long what opens after setup waits for Getting started. */
const IN_PLACE_WITHIN_MS = 5000;

/**
 * Settles once Getting started, where it is being made, is listed in a
 * window, so what opens after it is in front of the group it brings up; or
 * after `IN_PLACE_WITHIN_MS`, so a slow or failed one holds nothing back.
 */
export async function gettingStartedInPlace(): Promise<void> {
  await Promise.race([
    running.then(whenGettingStartedListed),
    new Promise((resolve) => {
      setTimeout(resolve, IN_PLACE_WITHIN_MS);
    }),
  ]);
}

/**
 * Makes Getting started again from the content file, for development: takes
 * back the groups and the unsent drafts it made last time, reuses its
 * project where that is still in use, and copies the demos' files over
 * their copies. Running it twice leaves one set.
 */
export function makeGettingStartedAgain(): Promise<void> {
  return inTurn(async (synced) => {
    await make(synced, {
      previous: gettingStartedMade(synced),
      refresh: true,
      show: true,
    });
  });
}

function makeWhenDue({ beforeFinish = false } = {}) {
  // Fixtures and clean rooms skip setup and get no Getting started.
  if (place === undefined || process.env.SKIP_ONBOARDING === "true") {
    return;
  }
  if (!beforeFinish && isSetupUp()) {
    return;
  }
  void inTurn(async (synced) => {
    await synced.caughtUp();
    if (isGettingStartedMade(synced)) {
      await showHere(synced);
      return;
    }
    await make(synced, { previous: undefined, refresh: false, show: isNew });
  }).catch((error: unknown) => {
    // Left for the next launch, or the next time setup moves.
    logger.warn("Getting started: not made", error);
  });
}

function inTurn(run: (synced: SyncedStore) => Promise<void>): Promise<void> {
  const next = running.then(async () => run(await onboardingStore()));
  running = next.catch(() => undefined);
  return next;
}

function onboardingStore(): Promise<SyncedStore> {
  if (place === undefined) {
    return Promise.reject(new Error("The workspace is not open yet"));
  }
  const { device } = place;
  store ??= openSyncedStore({
    ...mainStoreFolders("onboarding"),
    device,
    domain: "onboarding",
    onError: (error) => {
      logger.warn(
        "Getting started: could not read another device's record",
        error,
      );
    },
  });
  store.catch(() => {
    store = undefined;
  });
  return store;
}

async function make(
  synced: SyncedStore,
  {
    previous,
    refresh,
    show,
  }: {
    previous: GettingStartedMade | undefined;
    /** Copy the demos' files over their copies, as Make again does. */
    refresh: boolean;
    show: boolean;
  },
): Promise<void> {
  if (place === undefined) {
    throw new Error("The workspace is not open yet");
  }
  const { device } = place;
  const groups = groupsForPicks({
    toSetUp: await hostClient().internal.appStore.listServicesToSetUp(),
  });
  const project = await projectFor(previous?.project, groups, refresh);
  changeProjectWells(projectWellCommand("pin", { id: project }));
  const replacing = previous?.drafts ?? [];
  await loadedDrafts();
  const now = Date.now();
  const made = groups.map((group) => ({ draft: ulid(), group }));
  applyDraftOpsInMain(
    made.map(
      ({ draft, group }): DraftOp => ({
        draft: {
          createdAt: now,
          id: draft,
          prefilled: group.words,
          projectId: project,
          updatedAt: now,
          words: group.words,
        },
        type: "create",
      }),
    ),
  );
  await recordGettingStartedMade(
    synced,
    {
      computers: await computersUsingWorkspace(),
      drafts: made.map(({ draft }) => draft),
      groups: made.map(({ draft, group }) => ({ draft, name: group.name })),
      project,
    },
    device,
  );
  listGettingStarted({
    groups: made.map(({ draft, group }) => ({ draft, name: group.name })),
    id: ulid(),
    project,
    replacing,
    show,
  });
  logger.info(`Getting started: made ${made.length} group(s)`);
}

/**
 * Puts Getting started in this computer's sidebar where another computer
 * made it while this one was using the workspace: pins its project, if it
 * is still there, and lists the groups of its drafts never sent, quietly.
 * Once per computer, so a project unpinned here stays unpinned.
 */
async function showHere(synced: SyncedStore): Promise<void> {
  const made = gettingStartedMade(synced);
  if (place === undefined || made === undefined) {
    return;
  }
  const { device } = place;
  if (!isOwedHere(synced, device)) {
    return;
  }
  const project = (await hostClient().internal.chats.listProjects()).find(
    (each) =>
      each.id === made.project &&
      each.aliasOf === undefined &&
      each.retired !== true,
  );
  if (project !== undefined) {
    changeProjectWells(projectWellCommand("pin", { id: project.id }));
    const unsent = new Set(
      (await loadedDrafts())
        .filter((draft) => draft.send === undefined)
        .map((draft) => draft.id),
    );
    const groups = (made.groups ?? []).filter(({ draft }) => unsent.has(draft));
    if (groups.length > 0) {
      listGettingStarted({
        groups,
        id: ulid(),
        project: project.id,
        replacing: [],
        show: false,
      });
    }
    logger.info(`Getting started: shown here with ${groups.length} group(s)`);
  }
  await recordShownHere(synced, device);
}

/**
 * The computers using the workspace now, by device id: every device folder
 * whose `device.json` names a computer, this one included, and no phone.
 */
async function computersUsingWorkspace(): Promise<string[]> {
  const { devicesDir } = mainDevicesFolder();
  const folders = await fs.readdir(devicesDir).catch(() => []);
  const computers = await Promise.all(
    folders.map(async (folder) => {
      const device = DeviceIdSchema.safeParse(folder).data;
      if (device === undefined) {
        return [];
      }
      const file = await readDeviceFile({ device, devicesDir });
      return file !== undefined && file.platform !== "ios" ? [device] : [];
    }),
  );
  return computers.flat();
}

/** How long after a window closed the groups Make again replaced that their drafts go: a box still on one writes its words into a new draft as its draft goes. */
const TAKE_BACK_AFTER_MS = 2000;

/**
 * Takes back the drafts Make again replaced, once a window has closed the
 * groups showing them. A draft sent since is a chat now, and stays.
 */
export function takeBackReplacedDrafts(replacing: readonly string[]): void {
  if (replacing.length === 0) {
    return;
  }
  setTimeout(() => {
    void loadedDrafts().then((drafts) => {
      const ops = drafts
        .filter(
          (draft) => replacing.includes(draft.id) && draft.send === undefined,
        )
        .map((draft): DraftOp => ({ id: draft.id, type: "remove" }));
      if (ops.length > 0) {
        applyDraftOpsInMain(ops);
      }
    });
  }, TAKE_BACK_AFTER_MS);
}

/**
 * The project's id: the one made last time where it is still there, back in
 * use if it was deleted, its instructions written again (and on Make again
 * its icon and color); else a new one with
 * its instructions. Either way its folder gets the demos' files. A project of
 * the person's own already called that is used as it is, its folder and
 * `AGENTS.md` left alone, and so is one they deleted, which comes back.
 */
async function projectFor(
  previous: string | undefined,
  groups: readonly GettingStartedGroup[],
  refresh: boolean,
): Promise<string> {
  const host = hostClient();
  const projects = await host.internal.chats.listProjects();
  const kept = projects.find(
    (project) => project.id === previous && project.aliasOf === undefined,
  );
  if (kept !== undefined) {
    await host.internal.projects.updateProject({
      change: {
        // Make again takes up a changed mark, as it does changed groups.
        ...(refresh && {
          color: GETTING_STARTED.color,
          icon: GETTING_STARTED.icon,
        }),
        instructions: await placeAndInstruct(kept.folder, groups, refresh),
        retired: false,
      },
      projectId: kept.id,
    });
    return kept.id;
  }
  const isNamed = projects.some(
    (project) =>
      project.name.toLowerCase() === GETTING_STARTED.name.toLowerCase(),
  );
  const created = await host.internal.projects.createProject({
    color: GETTING_STARTED.color,
    icon: GETTING_STARTED.icon,
    name: GETTING_STARTED.name,
  });
  if (!isNamed) {
    const details = await host.internal.projects.projectDetails({
      projectId: created.id,
    });
    const instructions = await placeAndInstruct(
      details?.folder ?? created.folder,
      groups,
      refresh,
    );
    // A folder that was already there keeps any instructions file in it,
    // which may be the person's.
    if (details?.instructionsPath === undefined) {
      await host.internal.projects.updateProject({
        change: { instructions },
        projectId: created.id,
      });
    }
  }
  return created.id;
}

/**
 * Copies the groups' demos into the project's folder on this computer and
 * gives back its `AGENTS.md`.
 */
async function placeAndInstruct(
  folder: string | undefined,
  groups: readonly GettingStartedGroup[],
  refresh: boolean,
): Promise<string> {
  const demos = groups.flatMap((group) => group.demo ?? []);
  if (folder !== undefined) {
    await placeDemos({
      demos,
      pagesDir: gettingStartedPagesDir({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        unpackaged: UNPACKAGED_PAGES_DIR,
      }),
      projectDir: folder,
      refresh,
    }).catch((error: unknown) => {
      // The groups are still worth making; a demo short of its files says so in its chat.
      logger.warn("Getting started: demos not placed", error);
    });
  }
  return GETTING_STARTED.instructions(groups);
}

/** The drafts once main has read the folder. */
function loadedDrafts(): Promise<readonly Draft[]> {
  return new Promise((resolve) => {
    const stop = watchDrafts((snapshot) => {
      if (snapshot.loading !== true) {
        queueMicrotask(() => {
          stop();
        });
        resolve(snapshot.drafts);
      }
    });
  });
}
