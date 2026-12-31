import { describe, expect, it } from "vitest";

import {
  codeInDiskImages,
  codeInDownloadName,
  codeInSetupLog,
} from "./download-name";

const CODE = "k7f2m4qx5t";

describe("codeInDownloadName", () => {
  it.each([
    `Instrument-${CODE}.dmg`,
    `Instrument-${CODE} (1).dmg`,
    `Instrument-${CODE}(12).dmg`,
    `Instrument-${CODE} 2.dmg`,
    `Instrument-${CODE}-2.dmg`,
    `Instrument-${CODE}-Setup.exe`,
    `Instrument-${CODE}-Setup (1).exe`,
  ])("reads the code in %s", (name) => {
    expect(codeInDownloadName(name)).toBe(CODE);
  });

  it.each([
    ["the plain download", "Instrument-mac-3.1.20-arm64.dmg"],
    ["a digit no code has", "Instrument-k7f2m9qx5t.dmg"],
    ["a longer code", `Instrument-${CODE}a.dmg`],
    ["another app", `Other-${CODE}.dmg`],
    ["an installer with no Setup", `Instrument-${CODE}.exe`],
    ["words after the code", `Instrument-${CODE} final.dmg`],
  ])("finds none in %s", (_, name) => {
    expect(codeInDownloadName(name)).toBeUndefined();
  });
});

describe("codeInDiskImages", () => {
  const image = (name: string, mount?: string) => ({
    "image-path": `/Users/mac-user/Downloads/${name}`,
    "system-entities": [
      { "dev-entry": "/dev/disk4" },
      ...(mount === undefined ? [] : [{ "mount-point": mount }]),
    ],
  });
  const read = (images: object[], appPath = "/Applications/Instrument.app/x") =>
    codeInDiskImages(JSON.stringify({ images }), appPath);

  it("reads the mounted image with a code among others", () => {
    expect(
      read([
        image("Other.dmg", "/Volumes/Other"),
        image(`Instrument-${CODE} (1).dmg`, "/Volumes/Instrument"),
        { "image-path": undefined },
      ]),
    ).toBe(CODE);
  });

  it("takes the image the app runs from over one opened later", () => {
    const images = [
      image(`Instrument-${CODE}.dmg`, "/Volumes/Instrument"),
      image("Instrument-aaaaaaaaaa.dmg", "/Volumes/Instrument 1"),
    ];
    expect(read(images)).toBe("aaaaaaaaaa");
    expect(read(images, "/Volumes/Instrument/Instrument.app/x")).toBe(CODE);
  });

  it("passes over an image that is not mounted", () => {
    expect(read([image(`Instrument-${CODE}.dmg`)])).toBeUndefined();
  });
});

describe("codeInSetupLog", () => {
  const ran = (name: string) =>
    String.raw`[setup:812] [12:00:00] [INFO]     Location: "C:\\Users\\windows-user\\Downloads\\${name}"`;

  it("reads the installer that ran last, whatever the app's updater logged since", () => {
    const log = [
      ran("Instrument-aaaaaaaaaa-Setup.exe"),
      "[setup:812] [12:00:00] [INFO] Preparing bundle",
      ran(`Instrument-${CODE}-Setup (1).exe`),
      String.raw`[update:90] [12:01:00] [INFO]     Location: "C:\\Users\\windows-user\\AppData\\Local\\Instrument\\Update.exe"`,
    ].join("\r\n");
    expect(codeInSetupLog(log)).toBe(CODE);
  });

  it("finds none where the last installer had no code", () => {
    expect(
      codeInSetupLog(
        `${ran(`Instrument-${CODE}-Setup.exe`)}\n${ran("Instrument-Setup.exe")}`,
      ),
    ).toBeUndefined();
    expect(codeInSetupLog("")).toBeUndefined();
  });
});
