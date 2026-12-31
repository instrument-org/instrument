import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import {
  dropboxFolders,
  nextcloudFolders,
  serviceOnDisk,
  syncAppSettings,
} from "./sync-app-folders";

const DATABASE = ".sync_0123456789ab.db";

describe("syncAppSettings", () => {
  // One row for each way the places differ.
  it.each([
    [
      "darwin",
      "/Users/casey",
      {},
      {
        dropbox: ["/Users/casey/.dropbox/info.json"],
        nextcloud: ["/Users/casey/Library/Preferences/Nextcloud/nextcloud.cfg"],
        owncloud: ["/Users/casey/Library/Preferences/ownCloud/owncloud.cfg"],
      },
    ],
    [
      "linux",
      "/home/casey",
      { xdgConfigHome: "settings" },
      {
        dropbox: ["/home/casey/.dropbox/info.json"],
        nextcloud: [
          "/home/casey/.config/Nextcloud/nextcloud.cfg",
          "/home/casey/.var/app/com.nextcloud.desktopclient.nextcloud/config/Nextcloud/nextcloud.cfg",
        ],
        owncloud: ["/home/casey/.config/ownCloud/owncloud.cfg"],
      },
    ],
    [
      "linux",
      "/home/casey",
      { xdgConfigHome: "/settings" },
      {
        dropbox: ["/home/casey/.dropbox/info.json"],
        nextcloud: [
          "/settings/Nextcloud/nextcloud.cfg",
          "/home/casey/.var/app/com.nextcloud.desktopclient.nextcloud/config/Nextcloud/nextcloud.cfg",
        ],
        owncloud: ["/settings/ownCloud/owncloud.cfg"],
      },
    ],
    [
      "win32",
      "C:\\Users\\casey",
      { appData: "D:\\Roaming" },
      {
        dropbox: [
          "D:\\Roaming\\Dropbox\\info.json",
          "C:\\Users\\casey\\AppData\\Local\\Dropbox\\info.json",
        ],
        nextcloud: ["D:\\Roaming\\Nextcloud\\nextcloud.cfg"],
        owncloud: ["D:\\Roaming\\ownCloud\\owncloud.cfg"],
      },
    ],
  ] as const)("on %s with home %s and %o", (platform, home, env, places) => {
    expect(syncAppSettings({ env, home, platform })).toEqual(places);
  });
});

describe("dropboxFolders", () => {
  it("reads each account's folder, past one it can't", () => {
    const info = {
      business: { host: 2, is_team: true, path: "D:\\Dropbox (Acme)" },
      other: { host: 3 },
      personal: { host: 1, path: "/mnt/disk/Dropbox" },
      version: 2,
    };
    expect(dropboxFolders(JSON.stringify(info))).toEqual([
      "D:\\Dropbox (Acme)",
      "/mnt/disk/Dropbox",
    ]);
  });

  it.each(["", "{", "null", "[]"])("reads none from %j", (info) => {
    expect(dropboxFolders(info)).toEqual([]);
  });
});

describe("nextcloudFolders", () => {
  it("reads each folder with its database, as Qt writes them", () => {
    const settings = [
      "[General]",
      "clientVersion=34.0.8",
      "[Accounts]",
      String.raw`0\Folders\1\journalPath=.sync_0123456789ab.db`,
      String.raw`0\Folders\1\localPath=C:/Users/casey/Nextcloud/`,
      String.raw`0\Folders\1\targetPath=/`,
      String.raw`0\FoldersWithPlaceholders\2\localPath="D:\\Work, home\\"`,
      String.raw`0\FoldersWithPlaceholders\2\journalPath=._sync_ba9876543210.db`,
      // Qt 5 wrote a letter outside Latin-1 so, and Qt 6 writes it as it is.
      String.raw`1\Multifolders\3\localPath=/home/casey/\x4e91/`,
      String.raw`1\Multifolders\3\journalPath=.sync_00000000000a.db`,
      String.raw`1\Multifolders\4\localPath=/home/casey/no database/`,
      "",
    ].join("\r\n");
    expect(nextcloudFolders(settings)).toEqual([
      { database: ".sync_0123456789ab.db", root: "C:/Users/casey/Nextcloud/" },
      { database: "._sync_ba9876543210.db", root: "D:\\Work, home\\" },
      { database: ".sync_00000000000a.db", root: "/home/casey/云/" },
    ]);
  });
});

describe("serviceOnDisk", () => {
  const temp = withTempDir("sync-app-folders");
  const at = (...names: string[]) => path.join(temp.path, ...names);
  const NO_SETTINGS = { dropbox: [], nextcloud: [], owncloud: [] };

  /** What `folder` is synced by, with no app's settings but the ones given and home a folder of its own. */
  const serviceOf = (
    folder: string | string[],
    given: Partial<Parameters<typeof serviceOnDisk>[1]> = {},
  ) =>
    serviceOnDisk([folder].flat(), {
      home: at("home"),
      platform: "linux",
      settings: NO_SETTINGS,
      ...given,
    });

  async function write(file: string, text = "") {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    return file;
  }

  it("finds a folder in one with Syncthing's marker, and not one beside it", async () => {
    await fs.mkdir(at("Sync", ".stfolder"), { recursive: true });
    // Not made yet, as a folder that has not arrived isn't.
    expect(serviceOf(at("Sync", "Work", "Instrument"))).toBe("syncthing");
    expect(serviceOf(at("Sync"))).toBe("syncthing");
    expect(serviceOf(at("Sync 2", "Instrument"))).toBeUndefined();
  });

  it("finds a folder in one Dropbox was moved to, by either spelling", async () => {
    const info = await write(
      at("info.json"),
      JSON.stringify({ personal: { path: at("disk", "Dropbox") } }),
    );
    const settings = { ...NO_SETTINGS, dropbox: [at("none.json"), info] };
    const inside = at("disk", "Dropbox", "Instrument");
    expect(serviceOf(inside, { settings })).toBe("dropbox");
    expect(serviceOf([inside, at("elsewhere")], { settings })).toBe("dropbox");
    expect(serviceOf(at("disk", "Dropbox 2"), { settings })).toBeUndefined();
  });

  it("takes no folder from a path in the settings that isn't whole", async () => {
    // An empty path resolves to the working directory.
    const info = await write(
      at("info.json"),
      JSON.stringify({ personal: { path: "" } }),
    );
    expect(
      serviceOf(path.join(process.cwd(), "Instrument"), {
        settings: { ...NO_SETTINGS, dropbox: [info] },
      }),
    ).toBeUndefined();
  });

  it("recognizes nothing by settings it can't read", async () => {
    const huge = await write(
      at("huge.json"),
      JSON.stringify({
        filler: "x".repeat(1024 * 1024),
        personal: { path: at("Dropbox") },
      }),
    );
    await fs.mkdir(at("folder.cfg"));
    expect(
      serviceOf(at("Dropbox", "Instrument"), {
        settings: {
          dropbox: [huge],
          nextcloud: [at("folder.cfg")],
          owncloud: [at("none.cfg")],
        },
      }),
    ).toBeUndefined();
  });

  it.each(["nextcloud", "owncloud"] as const)(
    "finds a folder %s's settings name while its database is there",
    async (service) => {
      // Qt writes a folder with forward slashes on Windows too.
      const root = at("Cloud").replaceAll("\\", "/");
      const file = await write(
        at("app.cfg"),
        `[Accounts]\n0\\Folders\\1\\localPath=${root}/\n0\\Folders\\1\\journalPath=${DATABASE}\n`,
      );
      const settings = { ...NO_SETTINGS, [service]: [file] };
      const folder = at("Cloud", "Instrument");
      expect(serviceOf(folder, { settings })).toBeUndefined();
      await write(at("Cloud", DATABASE));
      expect(serviceOf(folder, { settings })).toBe(service);
      expect(serviceOf(at("Other"), { settings })).toBeUndefined();
    },
  );

  it("finds Nextcloud's database on a Mac by listing, in the home folder only", async () => {
    for (const root of ["home/Nextcloud", "home/Documents/Cloud", "disk"]) {
      await write(at(root, DATABASE));
    }
    await write(at("home/ownCloud/.sync_journal.db"));
    const mac = { platform: "darwin" } as const;
    const inside = at("home/Nextcloud/Instrument");
    expect(serviceOf(inside, mac)).toBe("nextcloud");
    expect(serviceOf(inside)).toBeUndefined();
    expect(serviceOf(at("home/ownCloud/Instrument"), mac)).toBeUndefined();
    // macOS would ask the person before the app lists these.
    expect(serviceOf(at("home/Documents/Cloud/a"), mac)).toBeUndefined();
    expect(serviceOf(at("disk/Instrument"), mac)).toBeUndefined();
  });

  it("lists a folder once for the files asked about in it", async () => {
    await write(at("home/Notes/a.md"));
    const list = vi.spyOn((await import("node:fs")).default, "opendirSync");
    const mac = { platform: "darwin" } as const;
    for (const name of ["a.md", "b.md", "c.md"]) {
      serviceOf(at("home/Notes", name), mac);
    }
    const listed = list.mock.calls.map(([dir]) => String(dir));
    list.mockRestore();
    expect(listed.filter((dir) => dir === at("home/Notes"))).toHaveLength(1);
  });
});
