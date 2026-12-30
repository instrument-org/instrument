import { describe, expect, it } from "vitest";

import { type CloudService } from "../schemas/cloud-service";
import { type CloudFacts, cloudServiceOf } from "./cloud-service";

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
    home: HOMES[platform],
    oneDriveDirs: ["C:\\Users\\casey\\OneDrive - Acme"],
    platform,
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
    ["C:\\Users\\casey\\Instrument", facts("win32"), undefined],
    [
      "/home/casey/Documents/Instrument",
      facts("linux", ["Documents"]),
      undefined,
    ],
  ])("%s (case %#)", (folder, given, service) => {
    expect(cloudServiceOf(folder, given)).toBe(service);
  });
});
