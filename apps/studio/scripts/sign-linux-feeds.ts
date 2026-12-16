/**
 * Signs a release's Linux update feeds, so the app can tell one the release
 * made from one somebody else put in the bucket (docs/architecture/auto-updater.md).
 *
 *   ELECTRON_BUILDER_UPDATE_SIGN_KEY=<base64 of the PEM file> \
 *     node sign-linux-feeds.ts <dir>
 *
 * Adds `signature` and `signatures` to every `*-linux*.yml` at the top of
 * `<dir>`, leaving the rest of the file as electron-builder wrote it, then
 * checks each file as written with the keys the app ships
 * (`UPDATE_FEED_PUBLIC_KEYS`). Fails, so the publish job uploads nothing, when
 * the app ships no key, the private key is missing or unreadable, or the app
 * would refuse what it signed. It runs after everything that writes or removes
 * a feed, and right before the upload.
 *
 * The variable is the one electron-builder 27 reads, in the same form. It may
 * hold several PEM keys one after the other, and the feed is then signed with
 * each.
 *
 * Dependency-free so the publish job, where the private key is, runs no
 * package's code: it reads YAML through `yq`, as merge-mac-feeds.ts does.
 */
import { execFileSync } from "node:child_process";
import {
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
} from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { UPDATE_FEED_PUBLIC_KEYS } from "../../../packages/shared/src/constants.ts";
import {
  canonicalFeed,
  feedKeyId,
  feedShapeProblem,
  feedSignatureProblem,
  parseFeedPublicKey,
  type UpdateFeed,
} from "../src/electron-main/lib/update-feed-signature.ts";

const KEY_VARIABLE = "ELECTRON_BUILDER_UPDATE_SIGN_KEY";
const LINUX_FEED = /-linux(?:-[^.]+)?\.yml$/;

/**
 * Throws unless a release of this checkout would ship a usable key. Every key
 * is read, since one that is not a key fails the app's every update check,
 * whichever key signed the feed.
 */
export function requireFeedPublicKeys(publicKeys: readonly string[]) {
  if (publicKeys.length === 0) {
    throw new Error(
      "UPDATE_FEED_PUBLIC_KEYS in packages/shared/src/constants.ts is empty, so the app would ship without a key to check Linux updates with. Create one first (docs/architecture/releasing.md#the-linux-feed-key).",
    );
  }
  publicKeys.forEach((key, index) => {
    try {
      parseFeedPublicKey(key);
    } catch (error) {
      throw new Error(
        `Entry ${index + 1} of UPDATE_FEED_PUBLIC_KEYS is not an Ed25519 public key in base64 SPKI form`,
        { cause: error },
      );
    }
  });
}

/** The private keys in the secret's value. Its errors never show the value. */
export function readPrivateKeys(secret: string | undefined): KeyObject[] {
  if (!secret?.trim()) {
    throw new Error(`${KEY_VARIABLE} is not set`);
  }
  const blocks =
    Buffer.from(secret, "base64")
      .toString("utf8")
      .match(/-----BEGIN PRIVATE KEY-----[^-]+-----END PRIVATE KEY-----/g) ??
    [];
  if (blocks.length === 0) {
    throw new Error(`${KEY_VARIABLE} is not a PEM private key in base64`);
  }
  return blocks.map((pem) => {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ed25519") {
      throw new Error(`${KEY_VARIABLE} holds a key that is not Ed25519`);
    }
    return key;
  });
}

/**
 * `text` with a signature by each key added at its end. Throws when it is
 * already signed, or when the app would refuse the result.
 */
export function signFeed({
  parse,
  privateKeys,
  publicKeys,
  text,
}: {
  parse: (text: string) => UpdateFeed;
  privateKeys: KeyObject[];
  publicKeys: readonly string[];
  text: string;
}): string {
  const feed = parse(text);
  if (feed.signature !== undefined || feed.signatures !== undefined) {
    throw new Error("it is already signed");
  }
  const malformed = feedShapeProblem(feed);
  if (malformed) {
    throw new Error(malformed);
  }
  const signatures = privateKeys.map((key) => ({
    keyId: feedKeyId(createPublicKey(key)),
    signature: sign(null, Buffer.from(canonicalFeed(feed)), key).toString(
      "base64",
    ),
  }));
  const signed = [
    text.trimEnd(),
    // electron-builder repeats the first one here, for a reader of one key.
    ...signatures.slice(0, 1).map((it) => `signature: ${it.signature}`),
    "signatures:",
    ...signatures.flatMap(({ keyId, signature }) => [
      `  - keyId: '${keyId}'`,
      `    signature: ${signature}`,
    ]),
    "",
  ].join("\n");
  const problem = feedSignatureProblem(parse(signed), publicKeys);
  if (problem) {
    throw new Error(`the app would refuse it: ${problem}`);
  }
  return signed;
}

function parseWithYq(text: string): UpdateFeed {
  const feed: unknown = JSON.parse(
    execFileSync("yq", ["-p=yaml", "-o=json", "-"], {
      encoding: "utf8",
      input: text,
    }),
  );
  if (typeof feed !== "object" || feed === null) {
    throw new Error("it is not an update feed");
  }
  return feed;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: sign-linux-feeds.ts <dir>");
    process.exit(1);
  }
  requireFeedPublicKeys(UPDATE_FEED_PUBLIC_KEYS);
  const privateKeys = readPrivateKeys(process.env[KEY_VARIABLE]);
  // Checked apart from the feeds, since a release behind every channel has
  // none left to sign.
  const trusted = UPDATE_FEED_PUBLIC_KEYS.map((key) =>
    feedKeyId(parseFeedPublicKey(key)),
  );
  const signing = privateKeys.map((key) => feedKeyId(createPublicKey(key)));
  if (!signing.some((id) => trusted.includes(id))) {
    throw new Error(
      `The app trusts no key this release signs with: it trusts ${trusted.join(", ")}, and ${KEY_VARIABLE} is ${signing.join(", ")}`,
    );
  }
  for (const name of readdirSync(dir).filter((it) => LINUX_FEED.test(it))) {
    const file = path.join(dir, name);
    try {
      writeFileSync(
        file,
        signFeed({
          parse: parseWithYq,
          privateKeys,
          publicKeys: UPDATE_FEED_PUBLIC_KEYS,
          text: readFileSync(file, "utf8"),
        }),
      );
    } catch (error) {
      throw new Error(`Could not sign ${name}`, { cause: error });
    }
    console.log(`Signed ${name} with ${signing.join(", ")}`);
  }
}
