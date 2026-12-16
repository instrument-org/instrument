/**
 * Checks that an update feed (`latest-linux.yml` and its siblings) was signed
 * with one of Instrument's keys, before anything it names is downloaded.
 *
 * The signature is electron-builder's `EBUM1` signed update manifest: Ed25519
 * over a canonical form of the feed, in its `signature` and `signatures`
 * fields. electron-updater 7 makes and checks the same one, and 6 ignores both
 * fields. The canonical form is a wire format that installed builds check, so
 * it must stay byte for byte electron-builder's.
 *
 * `canonicalFeed` and `feedShapeProblem` are ported from
 * packages/builder-util-runtime/src/updateManifestSignature.ts in
 * electron-userland/electron-builder at a2e8bdb1df77:
 *
 *   The MIT License (MIT). Copyright (c) 2015 Loopline Systems.
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the "Software"),
 *   to deal in the Software without restriction, including without limitation
 *   the rights to use, copy, modify, merge, publish, distribute, sublicense,
 *   and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions: The
 *   above copyright notice and this permission notice shall be included in all
 *   copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED
 *   "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
 *   NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
 *   PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 *   HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
 *   ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 *   CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * Loads nothing but Node, since the release's publish job runs it with no
 * packages installed (scripts/sign-linux-feeds.ts).
 */
import type { AppUpdater } from "electron-updater";

import {
  createHash,
  createPublicKey,
  type KeyObject,
  verify,
} from "node:crypto";

/** A feed as parsed, which may hold anything: only a verified one is typed by its schema. */
export interface UpdateFeed {
  allowCatalogSignature?: unknown;
  files?: unknown;
  minimumSystemVersion?: unknown;
  packages?: unknown;
  signature?: unknown;
  signatures?: unknown;
  stagingPercentage?: unknown;
  version?: unknown;
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Each entry of a feed's list, a malformed one as an entry with no fields. */
const listOf = (value: unknown): Fields[] =>
  Array.isArray(value)
    ? value.map((entry: unknown) => (isFields(entry) ? entry : {}))
    : [];

// JSON quotes a string, so no value can pass for a separator or another line,
// and an absent one is empty, which nothing present encodes to.
const encode = (value: unknown) =>
  value === undefined || value === null ? "" : (JSON.stringify(value) ?? "");

/** The text a feed's signature is over. */
export function canonicalFeed(feed: UpdateFeed): string {
  const files = listOf(feed.files).map((file) =>
    [
      `file:${encode(file.url)}`,
      encode(file.sha512),
      encode(file.size),
      ...(file.blockMapUrl === undefined || file.blockMapUrl === null
        ? []
        : [encode(file.blockMapUrl)]),
    ].join("\t"),
  );
  const packages = Object.entries(
    isFields(feed.packages) ? feed.packages : {},
  ).map(([arch, value]) => {
    const entry = isFields(value) ? value : {};
    return [
      `package:${encode(arch)}`,
      encode(entry.path),
      encode(entry.sha512),
      encode(entry.size),
      encode(entry.blockMapSize),
      entry.isAdminRightsRequired === true ? "1" : "",
    ].join("\t");
  });
  return [
    "EBUM1",
    `version:${encode(feed.version)}`,
    `staging:${encode(feed.stagingPercentage)}`,
    `minimumSystemVersion:${encode(feed.minimumSystemVersion)}`,
    ...(feed.allowCatalogSignature === true
      ? ["allowCatalogSignature:true"]
      : []),
    ...files.sort(),
    ...packages.sort(),
  ].join("\n");
}

/**
 * Why a feed cannot be one a signature protects, or undefined. A feed with no
 * `files` is refused because electron-updater would then download the
 * top-level `path`, which is not signed.
 */
export function feedShapeProblem(feed: UpdateFeed): string | undefined {
  const isText = (value: unknown) =>
    typeof value === "string" &&
    value !== "" &&
    // oxlint-disable-next-line no-control-regex -- what it refuses
    !/[\u0000-\u001F\u007F]/.test(value);
  const isAbsent = (value: unknown) => value === undefined || value === null;
  const isAbsentOrText = (value: unknown) => isAbsent(value) || isText(value);
  const isAbsentOrNumber = (value: unknown) =>
    isAbsent(value) || Number.isFinite(value);

  if (!isText(feed.version)) {
    return "its version is not plain text";
  }
  if (!isAbsentOrNumber(feed.stagingPercentage)) {
    return "its stagingPercentage is not a number";
  }
  if (
    feed.minimumSystemVersion !== "" &&
    !isAbsentOrText(feed.minimumSystemVersion)
  ) {
    return "its minimumSystemVersion is not plain text";
  }
  if (
    !isAbsent(feed.allowCatalogSignature) &&
    typeof feed.allowCatalogSignature !== "boolean"
  ) {
    return "its allowCatalogSignature is not true or false";
  }
  const files = listOf(feed.files);
  if (files.length === 0) {
    return "it lists no files";
  }
  if (
    !files.every(
      (file) =>
        isText(file.url) &&
        isText(file.sha512) &&
        isAbsentOrNumber(file.size) &&
        isAbsentOrText(file.blockMapUrl),
    )
  ) {
    return "it has a malformed entry in files";
  }
  if (isAbsent(feed.packages)) {
    return undefined;
  }
  if (
    !isFields(feed.packages) ||
    !Object.entries(feed.packages).every(
      ([arch, entry]) =>
        (arch === "" || isText(arch)) &&
        isFields(entry) &&
        isText(entry.path) &&
        isText(entry.sha512) &&
        isAbsentOrNumber(entry.size) &&
        isAbsentOrNumber(entry.blockMapSize) &&
        (isAbsent(entry.isAdminRightsRequired) ||
          typeof entry.isAdminRightsRequired === "boolean"),
    )
  ) {
    return "it has a malformed entry in packages";
  }
  return undefined;
}

/**
 * A trusted key from its base64 SPKI text, the form `UPDATE_FEED_PUBLIC_KEYS`
 * holds. Throws for anything else, a private key included.
 */
export function parseFeedPublicKey(text: string): KeyObject {
  const key = createPublicKey({
    format: "der",
    key: Buffer.from(text, "base64"),
    type: "spki",
  });
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error(
      `An update feed key must be Ed25519, not ${String(key.asymmetricKeyType)}`,
    );
  }
  return key;
}

/** What `signatures` calls a key: the hex SHA-256 of its public SPKI DER. */
export function feedKeyId(publicKey: KeyObject): string {
  return createHash("sha256")
    .update(publicKey.export({ format: "der", type: "spki" }))
    .digest("hex");
}

// The most signatures a feed may carry, as electron-builder has it.
const MAX_SIGNATURES = 16;

/**
 * Why a feed is not one signed with a trusted key, or undefined when it is.
 * Any key matching any signature will do, which is what lets a spare key be
 * trusted before it signs anything, and a feed be signed by the old key and
 * the new one while installs move over.
 */
export function feedSignatureProblem(
  feed: UpdateFeed,
  publicKeys: readonly string[],
): string | undefined {
  // A signature's `keyId` is not itself signed, so it decides nothing here.
  const signatures = new Set(
    [feed.signature, ...listOf(feed.signatures).map((it) => it.signature)]
      .filter((it) => typeof it === "string")
      .filter((it) => Buffer.from(it, "base64").length === 64),
  );
  if (signatures.size === 0) {
    return "it has no signature";
  }
  if (signatures.size > MAX_SIGNATURES) {
    return `it has ${signatures.size} signatures`;
  }
  const malformed = feedShapeProblem(feed);
  if (malformed) {
    return malformed;
  }
  const signed = Buffer.from(canonicalFeed(feed), "utf8");
  const trusted = publicKeys.map(parseFeedPublicKey);
  return trusted.some((key) =>
    [...signatures].some((signature) =>
      verify(null, signed, key, Buffer.from(signature, "base64")),
    ),
  )
    ? undefined
    : "no trusted key made its signature";
}

/**
 * Has every check refuse a feed no trusted key signed, before anything it
 * names is downloaded. `isUpdateSupported` is where electron-updater 6 asks the
 * app about a feed it has read: inside the check, whose failure is reported
 * like any other, and on the same object it then downloads by. Its own answer,
 * from the feed's minimum system version, still counts.
 *
 * A build with no key has nothing to check with and updates as if the feed
 * were signed. A release always has one (scripts/sign-linux-feeds.ts), and
 * refusing here would leave a copy built without one unable to update at all.
 */
export function requireSignedFeed(
  updater: Pick<AppUpdater, "isUpdateSupported">,
  {
    log,
    publicKeys,
  }: {
    log: { error: (error: Error) => void; warn: (message: string) => void };
    publicKeys: readonly string[];
  },
) {
  if (publicKeys.length === 0) {
    log.warn(
      "This build has no update feed key, so it installs updates without checking who signed them",
    );
    return;
  }
  const isSupported = updater.isUpdateSupported;
  updater.isUpdateSupported = (info) => {
    const problem = feedSignatureProblem(info, publicKeys);
    if (problem) {
      log.error(
        new Error(`Refusing the update feed for ${info.version}: ${problem}`),
      );
      throw new Error(
        "This update couldn’t be verified, so it wasn’t downloaded.",
      );
    }
    return isSupported(info);
  };
}
