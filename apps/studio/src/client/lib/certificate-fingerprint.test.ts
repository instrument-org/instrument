import { describe, expect, it } from "vitest";

import { fingerprintHex } from "./certificate-fingerprint";

describe("fingerprintHex", () => {
  it("reads Chromium's base64 fingerprint as hex pairs", () => {
    expect(fingerprintHex("sha256/AAEC/w==")).toBe("00 01 02 FF");
  });

  it("leaves a fingerprint it can't read as it is", () => {
    expect(fingerprintHex("sha256/not base64!")).toBe("sha256/not base64!");
  });
});
