import { type WorkspaceAppsConfig } from "../../types";
import {
  directoryIconUrl,
  macAppIconUrl,
  ownAppIconUrl,
} from "@instrument-org/shared/app-icon";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { type WorkspaceConfig } from "../../types";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { withTempDir } from "../../test/helpers/temp-dir";
import { runningDevicesFolder } from "../local-records/held-copies";
import { writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appStandingsOn, readAppList } from "./app-list";
import { recordConnection } from "./connection";
import { pictureVersion, setAppIcon } from "./icon";
import { AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { loadApp, publishSignIn } from "./store";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

const STUDIO = DeviceIdSchema.parse("dev_4H8N2P6R");
const LAPTOP = DeviceIdSchema.parse("dev_9T3V5W7Y");

const previous = getWorkspaceConfig();

function configure({
  directoryIconsDir,
  ...given
}: Pick<WorkspaceAppsConfig, "appUse" | "macIconStyle"> &
  Pick<WorkspaceConfig, "directoryIconsDir"> = {}) {
  apps = { ...createMemoryAppsConfig(), ...given };
  setWorkspaceConfig({
    ...previous,
    apps,
    ...(directoryIconsDir && { directoryIconsDir }),
  });
}

beforeEach(() => {
  configure();
});

afterEach(async () => {
  const { devicesDir } = runningDevicesFolder();
  await Promise.all(
    [STUDIO, LAPTOP].map((device) =>
      fs.rm(path.join(devicesDir, device), { force: true, recursive: true }),
    ),
  );
  setWorkspaceConfig(previous);
  await forgetApps();
});

/** Asana on its own server, and the key to its API beside it. */
async function seedAsana() {
  await seedApp("asana", {
    name: "Asana",
    setup: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.asana.com/v2/mcp",
    },
  });
  await seedApp("asana.api", {
    name: "Asana",
    setup: {
      auth: { kind: "bearer" },
      service: "asana",
      test: { path: "/users/me" },
      type: "api",
      url: "https://app.asana.com/api/1.0",
    },
  });
}

/** Has the workspace's other computer `device` say where it stands on an app. */
async function stands(
  device: typeof STUDIO,
  slug: string,
  status: "connected" | "needs-sign-in" = "connected",
) {
  const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
  await publishSignIn(device, slug, { manifestHash, status, updatedAt: 1 });
}

async function named(device: typeof STUDIO, name: string) {
  await writeDeviceFile({
    device,
    devicesDir: runningDevicesFolder().devicesDir,
    file: { name, platform: "darwin" },
  });
}

describe("readAppList", () => {
  it("lists an app once, connected here by its key alone, with its further connection inside it", async () => {
    await seedAsana();
    await named(STUDIO, "Mac Studio");
    await stands(STUDIO, "asana");
    await recordConnection(apps, "asana.api", {
      manifestHash: (await loadApp("asana.api"))._unsafeUnwrap().manifestHash,
      status: "connected",
    });

    const { apps: present, commandLines } = await readAppList(apps);
    expect(
      present.map((app) => ({
        connectedHere: app.connectedHere,
        connectedOn: app.connectedOn,
        offers: app.offers.map(({ id }) => id),
        slug: app.slug,
        status: app.status,
        ways: app.ways.map(({ slug, status }) => ({ slug, status })),
      })),
    ).toEqual([
      {
        connectedHere: true,
        connectedOn: undefined,
        offers: ["api"],
        slug: "asana",
        status: "untested",
        ways: [{ slug: "asana.api", status: "connected" }],
      },
    ]);
    expect(commandLines).toEqual([]);
  });

  it("lists the most used app first", async () => {
    for (const name of ["Alpha", "Beta"]) {
      const slug = name.toLowerCase();
      await seedApp(slug, {
        name,
        setup: { type: "web", url: `https://${slug}.example.com` },
      });
    }
    configure({ appUse: () => ({ beta: 3 }) });

    const { apps: present } = await readAppList(apps);
    expect(present.map(({ slug }) => slug)).toEqual(["beta", "alpha"]);
  });

  it("names the computers any of an app's connections works on, while none works here", async () => {
    await seedAsana();
    await named(STUDIO, "Mac Studio");
    await named(LAPTOP, "Sam’s Laptop");
    await stands(STUDIO, "asana");
    await stands(STUDIO, "asana.api");
    await stands(LAPTOP, "asana.api");

    const {
      apps: [asana],
    } = await readAppList(apps);
    expect(asana).toMatchObject({
      connectedHere: false,
      connectedOn: ["Mac Studio", "Sam’s Laptop"],
      offers: [],
    });
  });

  it.each([
    ["https://app.asana.com/api/1.0", { keyHelp: expect.any(Object) }],
    ["https://asana.example.com/api", { unlisted: true }],
  ])(
    "says where a key is made only for a listed address: %s",
    async (url, expected) => {
      await seedApp("asana", {
        name: "Asana",
        setup: {
          auth: { kind: "bearer" },
          test: { path: "/users/me" },
          type: "api",
          url,
        },
      });
      const {
        apps: [asana],
      } = await readAppList(apps);
      const { keyHelp, unlisted } = asana as {
        keyHelp?: unknown;
        unlisted?: true;
      };
      expect({
        ...(keyHelp !== undefined && { keyHelp }),
        ...(unlisted !== undefined && { unlisted }),
      }).toEqual(expected);
    },
  );
});

describe("the address an app's icon is drawn from", () => {
  const icons = withTempDir("directory-icons");
  const STYLE = "Dark|";
  const MAC_APP = "com.example.stopwatch";
  const STOPWATCH = {
    auth: { kind: "none" },
    macApp: MAC_APP,
    package: "Contents/MacOS/stopwatch-mcp",
    runtime: "app",
    type: "mcp-local",
  };

  async function iconOf(slug: string) {
    const { apps: present } = await readAppList(apps);
    return present.find((app) => app.slug === slug)?.icon;
  }

  it("names the directory's file for the service, and nothing where neither has one", async () => {
    await fs.writeFile(path.join(icons.path, "asana.svg"), "<svg/>");
    configure({
      directoryIconsDir: AbsolutePathSchema.parse(icons.path),
      macIconStyle: () => STYLE,
    });
    await seedAsana();
    await seedApp("diary", {
      name: "Diary",
      setup: { type: "web", url: "https://diary.example.com" },
    });

    expect(await iconOf("asana")).toBe(directoryIconUrl("asana.svg"));
    expect(await iconOf("diary")).toBeUndefined();
  });

  it("names the app's own by its bytes, then its Mac app's in the style macOS gives icons now", async () => {
    let style = STYLE;
    configure({ macIconStyle: () => style });
    await seedApp("stopwatch", { name: "Stopwatch", setup: STOPWATCH });
    const slug = AppSlugSchema.parse("stopwatch");
    const macApp = macAppIconUrl({ bundleId: MAC_APP, style: STYLE });

    expect(await iconOf(slug)).toBe(macApp);
    style = "Tinted|";
    expect(await iconOf(slug)).not.toBe(macApp);

    style = STYLE;
    const drawn = [];
    for (const text of ["<svg>one</svg>", "<svg>two</svg>"]) {
      const bytes = Buffer.from(text);
      await setAppIcon(slug, bytes, "icon.svg");
      const icon = await iconOf(slug);
      expect(icon).toBe(
        ownAppIconUrl({
          or: macApp,
          slug,
          version: pictureVersion({ bytes, fileName: "icon.svg" }),
        }),
      );
      drawn.push(icon);
    }
    expect(new Set(drawn).size).toBe(2);
  });

  it("names no Mac app's where there are none", async () => {
    configure({ macIconStyle: () => undefined });
    await seedApp("stopwatch", { name: "Stopwatch", setup: STOPWATCH });

    expect(await iconOf("stopwatch")).toBeUndefined();
  });
});

describe("appStandingsOn", () => {
  it.each([
    ["connected by its key alone", true, "connected"],
    ["signed out", false, "needs-sign-in"],
  ])(
    "gives an app one row on another computer: %s",
    async (_, byKey, status) => {
      await seedAsana();
      await stands(STUDIO, "asana", "needs-sign-in");
      if (byKey) {
        await stands(STUDIO, "asana.api");
      }
      expect(await appStandingsOn(STUDIO)).toEqual([
        { current: true, slug: "asana", status },
      ]);
    },
  );
});
