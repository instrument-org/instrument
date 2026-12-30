import { type DeviceId } from "../../schemas/device-id";
import type { HostClient } from "../workspace-host/host-router";

/**
 * The workspace's boot migrations, as its host serves them
 * (`internal.control.bootMigrations`): the steps the launch's upgrades run,
 * each in the host, in the order this module gives.
 */
type BootMigrations = HostClient["internal"]["control"]["bootMigrations"];

/** Where a launch's upgrade steps say what they did. */
interface UpgradeLog {
  info: (message: string) => void;
  warn: (message: string) => void;
}

/**
 * What the launch's upgrades run with: the workspace and this computer's
 * folder for it, the device the launch writes as, the host's boot
 * migrations, and what is the process's own: its log, its reporter and its
 * quit.
 */
export interface LaunchUpgrades {
  /** Reports what a step threw; no step stops the launch. */
  capture: (error: unknown) => void;
  deviceId: DeviceId;
  log: UpgradeLog;
  /** The workspace's machine folder (`workspaceMachineDirOf`). */
  machineDir: string;
  migrations: BootMigrations;
  /**
   * Whether a quit was approved while the steps run, whose teardown stops
   * the host they ask: the steps end between steps, unreported, and the
   * ones left wait for the next launch.
   */
  quitUnderWay: () => boolean;
  /** The records copier, whose first look the steps wait for. */
  records: { lookedOnce: () => Promise<void> };
  rootDir: string;
  /**
   * Whether `error` is the host's run ending under a step, which is thrown
   * on rather than reported, for the caller to make the steps again on the
   * next run.
   */
  runEndedUnder: (error: unknown) => boolean;
  /**
   * Runs a step known to have work with the update of the workspace folder
   * on the process's list of reasons a quit asks about.
   */
  whileUpdating: <T>(step: () => Promise<T>) => Promise<T>;
}

/**
 * The launch's upgrades of the workspace, in order, once the copier is
 * installed and has looked through the workspace folder, each on the started
 * run of the host (`migrations`), whose start installed the copier the steps
 * open their stores on: the guide for another coding agent opened in the
 * workspace is written, what a build before 3.0 kept as folders in
 * `Projects/` goes into the projects store, and names such a build wrote over
 * are given back. The steps open their stores on the local copy, which
 * then has every device's lines the workspace folder had: the first look on
 * a first launch can take as long as the folder takes to download, and a
 * step that ran on an empty local copy would write over what another device
 * already did. So none of them holds up the launch: the app runs from the
 * start without them, a project reading as an earlier build left it until
 * its step is done, as on a computer another device's changes have yet to
 * reach. Each step is idempotent, and a failure leaves its work for the
 * next launch, except a run of the host that ends under one, which is
 * thrown on (`runEndedUnder`) for the caller to make them all again on the
 * next run. The step over the projects a computer has yet to adopt runs with
 * the update on the quit's list of reasons (`whileUpdating`). A quit
 * approved while they run ends them between steps (`quitUnderWay`), its
 * teardown stopping the host they ask: the steps left wait for the next
 * launch, or for the caller to make them all again where the quit is taken
 * back, and none is reported.
 */
export async function upgradeWorkspace(launch: LaunchUpgrades): Promise<void> {
  await launch.records.lookedOnce();
  if (launch.quitUnderWay()) {
    return;
  }
  await writeGuide(launch);
  if (launch.quitUnderWay()) {
    return;
  }
  // Each project becomes a record naming its folder, with this computer's
  // list of its folders, and its `.instrument-project` goes. On a computer
  // that has adopted them, only a folder that still has a marker is read,
  // and the step costs a listing of `Projects/` where none has one.
  const adopted = await adoptedProjectFolders(launch);
  if (launch.quitUnderWay()) {
    return;
  }
  const adoptFolders = () => adoptProjects(launch);
  await (adopted ? adoptFolders() : launch.whileUpdating(adoptFolders));
  if (launch.quitUnderWay()) {
    return;
  }
  // Last, over every record the step above wrote.
  await giveBackProjectNames(launch);
}

/**
 * Reports a step's failure, except under a quit approved while it ran, whose
 * teardown stops the host the step was asking: the next launch makes the
 * step again. A run of the host that ended under the step otherwise
 * (`runEndedUnder`) is thrown on, for the caller to make the steps again on
 * the next run.
 */
function captureStepFailure(launch: LaunchUpgrades, error: unknown) {
  if (launch.quitUnderWay()) {
    return;
  }
  if (launch.runEndedUnder(error)) {
    throw error;
  }
  launch.capture(error);
}

/**
 * Write `.instrument/README.md` where it differs from this build's guide.
 * A failure must not block anything.
 */
async function writeGuide(launch: LaunchUpgrades) {
  const { rootDir } = launch;
  try {
    if (await launch.migrations.writeDataDirReadme({ rootDir })) {
      launch.log.info("Wrote the workspace guide in .instrument/README.md");
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Whether this computer has turned the projects in `Projects/` into records
 * over their folders. One that cannot tell reads as not yet, so the step
 * runs, which is idempotent.
 */
async function adoptedProjectFolders(launch: LaunchUpgrades): Promise<boolean> {
  try {
    return await launch.migrations.projectFoldersAdopted({
      machineDir: launch.machineDir,
    });
  } catch (error) {
    captureStepFailure(launch, error);
    return false;
  }
}

/**
 * Give every project a name and its folder in its record, list its folders
 * on this computer, and take each `.instrument-project` away, once per
 * computer and again while a folder still has one. A failure must not
 * block anything, and the next launch tries again.
 */
async function adoptProjects(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const adopted = await launch.migrations.adoptProjectFolders({
      machineDir: launch.machineDir,
      place: { device: deviceId, rootDir },
    });
    for (const step of adopted.done) {
      launch.log.info(`Projects: ${step}`);
    }
    for (const each of adopted.left) {
      launch.log.warn(`Projects: left ${each.where} as it was: ${each.reason}`);
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Give back the name of any project a build before 3.0 wrote over, which
 * one on another computer can do at any time, so every launch. A failure
 * must not block anything, and the next launch tries again.
 */
async function giveBackProjectNames(launch: LaunchUpgrades): Promise<void> {
  const { deviceId, rootDir } = launch;
  try {
    const { restored } = await launch.migrations.restoreProjectNames({
      device: deviceId,
      rootDir,
    });
    if (restored.length > 0) {
      launch.log.info(
        `Projects: gave back the name a build before 3.0 wrote over to ${restored.join(", ")}`,
      );
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}
