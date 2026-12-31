import { describe, expect, it } from "vitest";

import { type CloudService } from "../schemas/cloud-service";
import {
  type CloudFacts,
  cloudServiceOf,
  googleDriveRoots,
} from "./cloud-service";

describe("cloudServiceOf", () => {
  const HOMES = {
    darwin: "/Users/casey",
    linux: "/home/casey",
    win32: "C:\\Users\\casey",
  } as const;
  const facts = (
    platform: CloudFacts["platform"],
    synced: ("Desktop" | "Documents")[] = [],
  ): CloudFacts => ({
    googleDriveRoots: ["G:\\"],
    home: HOMES[platform],
    oneDriveDirs: ["C:\\Users\\casey\\OneDrive - Acme"],
    platform,
    serviceOnDisk: () => undefined,
    syncsToICloud: (folder) => synced.includes(folder),
  });

  it.each<[string, CloudFacts, CloudService | undefined]>([
    [
      "/Users/casey/Library/Mobile Documents/com~apple~CloudDocs/Instrument",
      facts("darwin"),
      "icloud-drive",
    ],
    [
      "/Users/casey/Library/CloudStorage/Dropbox/Instrument",
      facts("darwin"),
      "dropbox",
    ],
    [
      "/Users/casey/Library/CloudStorage/SyncCo-casey/Instrument",
      facts("darwin"),
      "other",
    ],
    ["/Users/casey/Library/CloudStorage", facts("darwin"), undefined],
    [
      "/Users/casey/Documents/Instrument",
      facts("darwin", ["Documents"]),
      "icloud-drive",
    ],
    ["/Users/casey/Documents/Instrument", facts("darwin"), undefined],
    [
      "/Users/casey/Documents/Instrument",
      facts("darwin", ["Desktop"]),
      undefined,
    ],
    ["/Users/casey/Instrument", facts("darwin", ["Documents"]), undefined],
    [
      "C:\\Users\\casey\\OneDrive - Acme\\Documents\\Instrument",
      facts("win32"),
      "onedrive",
    ],
    [
      "c:\\users\\casey\\iclouddrive\\Instrument",
      facts("win32"),
      "icloud-drive",
    ],
    ["g:\\Meine Ablage\\Instrument", facts("win32"), "google-drive"],
    ["C:\\Users\\casey\\Instrument", facts("win32"), undefined],
    [
      "/home/casey/Documents/Instrument",
      facts("linux", ["Documents"]),
      undefined,
    ],
  ])("%s (case %#)", (folder, given, service) => {
    expect(cloudServiceOf(folder, given)).toBe(service);
  });

  it("asks what is on the disk only for a folder nothing else places", () => {
    const asked: string[] = [];
    const given: CloudFacts = {
      ...facts("darwin"),
      serviceOnDisk: (folder) => {
        asked.push(folder);
        return "syncthing";
      },
    };
    expect(cloudServiceOf("/Users/casey/Instrument", given)).toBe("syncthing");
    // Looking inside a cloud storage folder could make the service answer.
    expect(
      cloudServiceOf("/Users/casey/Library/CloudStorage/Dropbox/a", given),
    ).toBe("dropbox");
    expect(asked).toEqual(["/Users/casey/Instrument"]);
  });
});

describe("googleDriveRoots", () => {
  const preferences = (...values: { mount_point_path?: string }[]) =>
    JSON.stringify({
      per_account_preferences: values.map((value, index) => ({
        key: `10${index}`,
        value,
      })),
    });
  const rootsOf = (
    folder: string,
    given: { labels?: Record<string, string>; preferences?: string },
  ) =>
    googleDriveRoots([folder], {
      home: "C:\\Users\\casey",
      labelOf: (root) => given.labels?.[root],
      preferences: given.preferences,
    });

  it("finds its drive by the label, in any language and with several accounts", () => {
    const labels = {
      "D:\\": "Backup of Google Drive files",
      "G:\\": "Google Drive",
      "H:\\": "casey@example.com - Google Drive",
    };
    // The settings name no place until the person picks one.
    const given = { labels, preferences: preferences({}) };
    expect(rootsOf("G:\\Meine Ablage\\Instrument", given)).toEqual(["G:\\"]);
    expect(rootsOf("H:\\My Drive\\Instrument", given)).toEqual(["H:\\"]);
    expect(rootsOf("D:\\Instrument", given)).toEqual([]);
  });

  it("finds a folder picked in place of a drive, but takes no letter from the settings", () => {
    const given = {
      labels: { "E:\\": "Photos" },
      preferences: preferences(
        { mount_point_path: "D:\\Work Drive" },
        { mount_point_path: "E" },
      ),
    };
    expect(rootsOf("d:\\work drive\\My Drive\\Instrument", given)).toEqual([
      "D:\\Work Drive",
    ]);
    expect(rootsOf("E:\\Instrument", given)).toEqual([]);
  });

  it("finds the mirrored folder only while an account is signed in", () => {
    const folder = "C:\\Users\\casey\\My Drive\\Instrument";
    expect(rootsOf(folder, { preferences: preferences({}) })).toEqual([
      "C:\\Users\\casey\\My Drive",
    ]);
    expect(rootsOf(folder, { preferences: preferences() })).toEqual([]);
    expect(rootsOf(folder, { preferences: "{" })).toEqual([]);
    expect(rootsOf(folder, {})).toEqual([]);
  });

  it("asks for no label but a drive letter's", () => {
    const asked: string[] = [];
    googleDriveRoots(["\\\\server\\share\\Instrument"], {
      home: "C:\\Users\\casey",
      labelOf: (root) => {
        asked.push(root);
        return undefined;
      },
      preferences: undefined,
    });
    expect(asked).toEqual([]);
  });
});
