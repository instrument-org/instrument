import { describe, expect, it } from "vitest";

import {
  helperSignArgs,
  helperSignatureProblem,
  keychainHandoffPath,
} from "./mac-sign";

const APP = "/dist/mac-arm64/Instrument.app";
const HELPER = keychainHandoffPath(APP);

describe("helperSignArgs", () => {
  it("signs the helper as electron-builder signs the app's other binaries, with the app's identifier", () => {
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
        { helper: HELPER, identifier: "com.finalpoint.instrument" },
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
        "com.finalpoint.instrument",
        "/dist/mac-arm64/Instrument.app/Contents/MacOS/instrument-keychain-handoff",
      ]
    `);
  });

  it("refuses to sign without an identity", () => {
    expect(() =>
      helperSignArgs(
        { app: APP },
        { helper: HELPER, identifier: "com.finalpoint.instrument" },
      ),
    ).toThrow("no signing identity");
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
    [signed("com.finalpoint.instrument", "0x10000(runtime)"), undefined],
    [
      signed("instrument-keychain-handoff", "0x10000(runtime)"),
      "it is signed with identifier instrument-keychain-handoff, and the app's is com.finalpoint.instrument",
    ],
    [
      signed("com.finalpoint.instrument", "0x20002(adhoc,linker-signed)"),
      "it isn't signed with the hardened runtime",
    ],
    [
      "code object is not signed at all",
      "it is signed with identifier none, and the app's is com.finalpoint.instrument",
    ],
  ])("reads %j", (output, problem) => {
    expect(helperSignatureProblem(output, "com.finalpoint.instrument")).toBe(
      problem,
    );
  });
});
