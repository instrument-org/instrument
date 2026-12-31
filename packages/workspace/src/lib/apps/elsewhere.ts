import { type WorkspaceAppsConfig } from "../../types";
import { computerName } from "../chat/asks";
import { mayDeviceBeInUse } from "../records/device-file";
import { type DeviceId } from "../records/device-id";
import { localRecordsLayout } from "../local-records/local-layout";
import { workspacePlaces } from "../workspace-places";
import {
  type AppInfo,
  type PublishedSignIn,
  listApps,
  removedApps,
  signInsElsewhere,
  withWays,
} from "./store";

/** A computer of the workspace's other ones an app is connected on. */
export interface ConnectedOn {
  /** The account it is signed in as there, where it says. */
  account?: string;
  /** The computer, named as the app names it (`computerName`). */
  computer: string;
  device: DeviceId;
}

/**
 * The workspace's other computers each app is connected on, by slug, and each
 * of its further ways by its name. A
 * standing counts only on the app's setup as it is now, since one on an
 * earlier setup may be for another site, and only from a computer still in
 * use: its `device.json` says it ran the app within a month, or says
 * nothing of it yet.
 */
export async function computersConnectedOn(
  apps: AppInfo[],
  now = Date.now(),
): Promise<Map<string, ConnectedOn[]>> {
  const places = workspacePlaces();
  const elsewhere = await signInsElsewhere(places.deviceId);
  // The local copy, which the copier takes each device's file into.
  const { devicesDir } = localRecordsLayout(places.workspaceMachineDir);
  const inUse = new Map<DeviceId, Promise<boolean>>();
  const isInUse = (device: DeviceId) => {
    let answer = inUse.get(device);
    if (answer === undefined) {
      answer = mayDeviceBeInUse({ device, devicesDir }, now);
      inUse.set(device, answer);
    }
    return answer;
  };
  const computers = new Map<string, ConnectedOn[]>();
  for (const app of await withWays(apps)) {
    const on = [];
    for (const standing of elsewhere.get(app.slug) ?? []) {
      if (
        standing.status === "connected" &&
        standing.manifestHash === app.manifestHash &&
        (await isInUse(standing.device))
      ) {
        on.push(standing);
      }
    }
    if (on.length === 0) {
      continue;
    }
    computers.set(
      app.slug,
      await Promise.all(
        on.map(async (standing) => ({
          ...(standing.account === undefined
            ? {}
            : { account: standing.account }),
          computer: await computerName(standing.device),
          device: standing.device,
        })),
      ),
    );
  }
  return computers;
}

/** The apps each of the workspace's other computers has connected (`computersConnectedOn`), by its device: "Tracker as sam@example.com". */
export async function appsConnectedOn(): Promise<Map<DeviceId, string[]>> {
  const { apps } = await listApps();
  const connected = await computersConnectedOn(apps);
  const byDevice = new Map<DeviceId, string[]>();
  for (const { name, slug } of await withWays(apps)) {
    for (const { account, device } of connected.get(slug) ?? []) {
      const words = account === undefined ? name : `${name} as ${account}`;
      const listed = byDevice.get(device) ?? [];
      // Two ways of one app read alike.
      byDevice.set(
        device,
        listed.includes(words) ? listed : [...listed, words],
      );
    }
  }
  return byDevice;
}

/**
 * Where each app is connected on the workspace's other computers
 * (`computersConnectedOn`), by slug, as a clause for the app's line:
 * "connected on Sam's MacBook Air as sam@example.com".
 */
export function connectedElsewhereClauses(
  computers: Map<string, ConnectedOn[]>,
): Map<string, string> {
  const clauses = new Map<string, string>();
  for (const [slug, on] of computers) {
    const where = on.map(
      ({ account, computer }) =>
        `${computer}${account === undefined ? "" : ` as ${account}`}`,
    );
    clauses.set(slug, `connected on ${where.join(" and on ")}`);
  }
  return clauses;
}

/**
 * Every account an app of the workspace is named with, in its setup or by any
 * computer's sign-in: all a chat's records can say of them.
 */
export async function namedAppAccounts(
  apps: Pick<WorkspaceAppsConfig, "connections">,
): Promise<string[]> {
  const places = workspacePlaces();
  const [{ apps: present }, connections, elsewhere] = await Promise.all([
    listApps(),
    apps.connections.list(),
    signInsElsewhere(places.deviceId),
  ]);
  const accounts = [
    ...(await withWays(present)).map(({ manifest }) => manifest.account),
    ...Object.values(connections).map(({ account }) => account),
    ...[...elsewhere.values()].flat().map(({ account }) => account),
    ...[...(await removedApps()).values()].map(({ account }) => account),
  ];
  return [...new Set(accounts.filter((account) => account !== undefined))];
}

/** Where each app is connected on the workspace's other computers, as clauses (`connectedElsewhereClauses`). */
export async function connectedElsewhere(
  apps: AppInfo[],
  now = Date.now(),
): Promise<Map<string, string>> {
  return connectedElsewhereClauses(await computersConnectedOn(apps, now));
}

/**
 * Where each app stands on one of the workspace's other computers, as it
 * last published (`publishSignIn`), by slug, and each further way by its
 * name.
 */
export async function signInsOn(
  device: DeviceId,
): Promise<Map<string, PublishedSignIn>> {
  const on = new Map<string, PublishedSignIn>();
  for (const [slug, standings] of await signInsElsewhere(
    workspacePlaces().deviceId,
  )) {
    const standing = standings.find((each) => each.device === device);
    if (standing) {
      const { device: _device, ...rest } = standing;
      on.set(slug, rest);
    }
  }
  return on;
}
