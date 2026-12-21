import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { localNetworkAccessIn } from "./mac-local-network";

// A keyed archive of NEPathRules shaped as macOS writes its Local Network
// rules, made with Python's plistlib for invented apps.
const RULES = fs.readFileSync(
  path.join(import.meta.dirname, "mac-local-network.test.plist"),
);

describe("localNetworkAccessIn", () => {
  it.each([
    ["com.example.allowed", "allowed"],
    ["com.example.denied", "denied"],
    ["com.example.unasked", "not-asked"],
    ["com.example.missing", "not-asked"],
  ])("reads %s as %s", (bundleId, access) => {
    expect(localNetworkAccessIn(RULES, bundleId)).toBe(access);
  });

  it("reads the app's own rule, not its helper's", () => {
    expect(localNetworkAccessIn(RULES, "com.example.allowed")).toBe("allowed");
    expect(localNetworkAccessIn(RULES, "com.example.allowed.helper")).toBe(
      "not-asked",
    );
  });

  it.each([
    ["an XML property list", Buffer.from("<?xml version='1.0'?><plist/>")],
    ["a cut-off file", RULES.subarray(0, RULES.length - 40)],
  ])("reads %s as unknown", (_, bytes) => {
    expect(localNetworkAccessIn(bytes, "com.example.allowed")).toBe("unknown");
  });

  it("reads a rule missing its answer as unknown", () => {
    expect(localNetworkAccessIn(RULES, "com.example.unreadable")).toBe(
      "unknown",
    );
  });
});
