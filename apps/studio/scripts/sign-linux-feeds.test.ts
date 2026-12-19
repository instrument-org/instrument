import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  readPrivateKeys,
  requireFeedPublicKeys,
  signFeed,
} from "./sign-linux-feeds";

// Made for this run: the real private key is in the release workflow alone.
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const spki = publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const base64 = (text: string) => Buffer.from(text).toString("base64");
const text = "version: 2.0.0\nfiles:\n  - url: a.deb\n    sha512: aGFzaA==\n";

describe("signFeed", () => {
  it("leaves the feed's own lines as they were", () => {
    const signed = signFeed({
      parse,
      privateKeys: [privateKey],
      publicKeys: [spki],
      text,
    });
    expect(signed.startsWith(text)).toBe(true);
    expect(() =>
      signFeed({
        parse,
        privateKeys: [privateKey],
        publicKeys: [spki],
        text: signed,
      }),
    ).toThrow("already signed");
  });

  it("fails when the app does not trust the key it signs with", () => {
    const other = generateKeyPairSync("ed25519").publicKey;
    expect(() =>
      signFeed({
        parse,
        privateKeys: [privateKey],
        publicKeys: [
          other.export({ format: "der", type: "spki" }).toString("base64"),
        ],
        text,
      }),
    ).toThrow("the app would refuse it");
  });
});

describe("readPrivateKeys", () => {
  it("reads every key in the secret", () => {
    const next = generateKeyPairSync("ed25519").privateKey;
    const both = base64(
      pem + next.export({ format: "pem", type: "pkcs8" }).toString(),
    );
    expect(
      readPrivateKeys(both).map((key) =>
        createPublicKey(key).equals(publicKey),
      ),
    ).toEqual([true, false]);
  });

  // An unset GitHub secret reaches the step as an empty string.
  it.each(["", pem, base64(base64(pem))])(
    "fails on a secret that is missing or in another form",
    (secret) => {
      expect(() => readPrivateKeys(secret)).toThrow(
        "ELECTRON_BUILDER_UPDATE_SIGN_KEY",
      );
    },
  );
});

describe("requireFeedPublicKeys", () => {
  it.each([
    ["none", []],
    ["a placeholder", [spki, "REPLACE_ME"]],
    ["a private key", [base64(pem)]],
  ])("fails on %s", (_, keys) => {
    expect(() => {
      requireFeedPublicKeys(keys);
    }).toThrow("UPDATE_FEED_PUBLIC_KEYS");
  });
});
