import { type WorkspaceAppsConfig } from "../../types";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { runningDevicesFolder } from "../local-records/held-copies";
import { writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";
import {
  appsConnectedOn,
  computersConnectedOn,
  namedAppAccounts,
} from "./elsewhere";
import { createMemoryAppsConfig } from "./memory-config";
import { listApps, loadApp, publishSignIn } from "./store";

let apps: WorkspaceAppsConfig;

const STUDIO = DeviceIdSchema.parse("dev_4H8N2P6R");
const LAPTOP = DeviceIdSchema.parse("dev_9T3V5W7Y");
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  apps = createMemoryAppsConfig();
  await seedApp("craft", {
    guide: "",
    name: "Craft",
    setup: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.craft.do/mcp",
    },
  });
});

afterEach(async () => {
  const { devicesDir } = runningDevicesFolder();
  await Promise.all(
    [STUDIO, LAPTOP].map((device) =>
      fs.rm(path.join(devicesDir, device), { force: true, recursive: true }),
    ),
  );
  await forgetApps();
});

/** The computer as its device file names it, last seen `daysAgo`. */
async function seen(device: typeof STUDIO, name: string, daysAgo: number) {
  // In the local copy, as the copier takes it in.
  const { devicesDir } = runningDevicesFolder();
  await writeDeviceFile({
    device,
    devicesDir,
    file: { name, platform: "darwin" },
    now: new Date(Date.now() - daysAgo * DAY),
  });
}

async function connectedOn(
  device: typeof STUDIO,
  { account, slug = "craft" }: { account?: string; slug?: string } = {},
) {
  const app = (await loadApp(slug))._unsafeUnwrap();
  await publishSignIn(device, slug, {
    ...(account && { account }),
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: 1,
  });
}

describe("computersConnectedOn", () => {
  it("names each computer in use the app is connected on, and leaves out one not seen in a month", async () => {
    await seen(STUDIO, "Mac Studio", 1);
    await seen(LAPTOP, "Old MacBook", 31);
    await connectedOn(STUDIO);
    await connectedOn(LAPTOP);

    const { apps: present } = await listApps();
    expect(await computersConnectedOn(present)).toEqual(
      new Map([["craft", [{ computer: "Mac Studio", device: STUDIO }]]]),
    );
  });

  it("names them for each of an app's connections, by its own name", async () => {
    await seedApp("craft.api", {
      name: "Craft",
      setup: {
        account: "Garden Club",
        auth: { kind: "bearer" },
        test: { path: "/me" },
        type: "api",
        url: "https://api.craft.example",
      },
    });
    await seen(STUDIO, "Mac Studio", 1);
    await connectedOn(STUDIO, {
      account: "sam@example.com",
      slug: "craft.api",
    });

    const { apps: present } = await listApps();
    expect(await computersConnectedOn(present)).toEqual(
      new Map([
        [
          "craft.api",
          [
            {
              account: "sam@example.com",
              computer: "Mac Studio",
              device: STUDIO,
            },
          ],
        ],
      ]),
    );
    expect(await appsConnectedOn()).toEqual(
      new Map([[STUDIO, ["Craft as sam@example.com"]]]),
    );
    // What a problem report takes out: the name in its setup, which no
    // connection has, and the one it is signed in as elsewhere.
    expect((await namedAppAccounts(apps)).toSorted()).toEqual([
      "Garden Club",
      "sam@example.com",
    ]);
  });
});
