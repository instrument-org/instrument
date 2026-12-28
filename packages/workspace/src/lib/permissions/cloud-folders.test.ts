import { type WorkspaceAppsConfig } from "../../types";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { buildAppsContextText } from "../apps/context";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { AppSlugSchema } from "../apps/manifest";
import { addAppToWorkspace, loadApp } from "../apps/store";
import { setUpFromDirectory } from "../apps/set-up";
import { withFolderLevel } from "../chat/drive-asks";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { shellPath } from "../workspace-fs-layout";
import { cloudFolders } from "./cloud-folders";
import { resetPermissionSettings, updatePermissionSettings } from "./rules";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

const previous = getWorkspaceConfig();
let home: string;

beforeEach(async () => {
  home = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "cloud-folders-")),
  );
  vi.spyOn(os, "homedir").mockReturnValue(home);
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...previous, apps });
  await fs.mkdir(path.join(home, "Dropbox"));
});

afterEach(async () => {
  await resetPermissionSettings();
  await forgetApps();
  setWorkspaceConfig(previous);
  vi.restoreAllMocks();
  await fs.rm(home, { force: true, recursive: true });
});

const setDropbox = (level: "allow" | "ask") =>
  updatePermissionSettings((settings) =>
    withFolderLevel(
      settings,
      AbsolutePathSchema.parse(path.join(home, "Dropbox")),
      level,
    ),
  );

it("lists a service's folder with the level Settings gives it", async () => {
  const dropbox = {
    name: "Dropbox",
    path: path.join(home, "Dropbox"),
    service: "dropbox",
  };
  expect(await cloudFolders()).toContainEqual({ ...dropbox, level: "ask" });
  await setDropbox("allow");
  expect(await cloudFolders()).toContainEqual({ ...dropbox, level: "allow" });
  await setDropbox("ask");
  expect(await cloudFolders()).toContainEqual({ ...dropbox, level: "ask" });
});

it.skipIf(process.platform !== "darwin")(
  "tells the services of the Mac's cloud folders, one with two accounts by each",
  async () => {
    for (const folder of [
      "Box-Box",
      "GoogleDrive-lee@example.com",
      "GoogleDrive-sam@example.com",
      "OneDrive-Personal",
      "Sketch-Files",
    ]) {
      await fs.mkdir(path.join(home, "Library", "CloudStorage", folder), {
        recursive: true,
      });
    }
    expect(
      (await cloudFolders()).map(({ name, service }) => [name, service]),
    ).toEqual([
      ["Box", "box"],
      ["Google Drive (lee@example.com)", "google-drive"],
      ["Google Drive (sam@example.com)", "google-drive"],
      ["OneDrive", "onedrive"],
      ["Dropbox", "dropbox"],
    ]);
  },
);

it("tells a chat where an app's allowed folder is, and nothing of one that asks", async () => {
  await seedApp("dropbox", {
    name: "Dropbox",
    setup: { service: "dropbox", type: "web", url: "https://www.dropbox.com" },
  });
  const folder = `dropbox's files at \`${shellPath(path.join(home, "Dropbox"))}\``;
  expect(await buildAppsContextText(apps)).not.toContain(folder);
  await setDropbox("allow");
  expect(await buildAppsContextText(apps)).toContain(folder);
});

it.each(["box", "dropbox", "google-drive", "icloud", "onedrive"])(
  "adds %s with no sign-in once its folder is allowed",
  async (service) => {
    const result = await setUpFromDirectory({
      apps,
      slug: service,
      way: "site",
    });
    expect(result).toEqual({ kind: "set-up", slug: service });
    await addAppToWorkspace(AppSlugSchema.parse(service));
    const app = (await loadApp(service))._unsafeUnwrap();
    expect(app.manifest.type).toBe("web");
    expect(app.neverConnected).not.toBe(true);
  },
);
