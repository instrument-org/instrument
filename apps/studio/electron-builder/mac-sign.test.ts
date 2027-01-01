import { describe, expect, it } from "vitest";

import {
  helperSignArgs,
  helperSignatureProblem,
  keychainCheckPath,
  withNamedHelper,
} from "./mac-sign";

const APP = "/dist/mac-arm64/Instrument.app";
const HELPER = keychainCheckPath(APP);

describe("helperSignArgs", () => {
  // The app is signed on a Mac, whose paths these are.
  it.skipIf(process.platform === "win32")(
    "signs the helper as electron-builder signs the app's other binaries, with the app's identifier",
    () => {
      expect(
        helperSignArgs(
          {
            app: APP,
            identity: "ABCDEF0123456789",
            keychain: "/tmp/csc/build.keychain",
            optionsForFile: () => ({
              additionalArguments: [],
              entitlements: "build/entitlements.mac.inherit.plist",
              hardenedRuntime: true,
            }),
          },
          { helper: HELPER, identifier: "com.oldhabit.instrument" },
        ),
      ).toMatchInlineSnapshot(`
      [
        "--sign",
        "ABCDEF0123456789",
        "--force",
        "--keychain",
        "/tmp/csc/build.keychain",
        "--timestamp",
        "--options",
        "runtime",
        "--entitlements",
        "build/entitlements.mac.inherit.plist",
        "--identifier",
        "com.oldhabit.instrument",
        "/dist/mac-arm64/Instrument.app/Contents/MacOS/instrument-keychain-check",
      ]
    `);
    },
  );

  it("refuses to sign without an identity", () => {
    expect(() =>
      helperSignArgs(
        { app: APP },
        { helper: HELPER, identifier: "com.oldhabit.instrument" },
      ),
    ).toThrow("no signing identity");
  });
});

describe("withNamedHelper", () => {
  it("signs the Mac helper under the app's name and every other file as asked", () => {
    const { optionsForFile } = withNamedHelper({
      app: APP,
      optionsForFile: () => ({ additionalArguments: ["--deep"] }),
    });
    const args = (file: string) =>
      optionsForFile?.(file, { platform: "darwin" })?.additionalArguments;
    expect(args(`${APP}/Contents/Resources/bin/instrument-mac`)).toEqual([
      "--deep",
      "--identifier",
      "Instrument",
    ]);
    expect(args(`${APP}/Contents/Resources/bin/instrument-mac.node`)).toEqual([
      "--deep",
    ]);
  });
});

describe("helperSignatureProblem", () => {
  const signed = (identifier: string, flags: string) =>
    `Executable=${HELPER}
Identifier=${identifier}
Format=Mach-O universal (x86_64 arm64)
CodeDirectory v=20500 size=1234 flags=${flags} hashes=30+7 location=embedded
TeamIdentifier=ABCDE12345`;

  it.each([
    [signed("com.oldhabit.instrument", "0x10000(runtime)"), undefined],
    [
      signed("instrument-keychain-check", "0x10000(runtime)"),
      "it is signed with identifier instrument-keychain-check, and the app's is com.oldhabit.instrument",
    ],
    [
      signed("com.oldhabit.instrument", "0x20002(adhoc,linker-signed)"),
      "it isn't signed with the hardened runtime",
    ],
    [
      "code object is not signed at all",
      "it is signed with identifier none, and the app's is com.oldhabit.instrument",
    ],
  ])("reads %j", (output, problem) => {
    expect(helperSignatureProblem(output, "com.oldhabit.instrument")).toBe(
      problem,
    );
  });
});
