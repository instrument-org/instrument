import fs from "node:fs/promises";

/**
 * Where macOS keeps each app's answer to Local Network Privacy ("Allow … to
 * find devices on local networks?"): a keyed archive of `NEPathRule`s, one
 * per signing identifier, readable by any app. Reading it never raises the
 * prompt, which a test connection to a local address would. The format is
 * Apple's own and undocumented, so anything unexpected in it reads as
 * `unknown`, never as an answer.
 */
export const LOCAL_NETWORK_RULES_PATH =
  "/Library/Preferences/com.apple.networkextension.plist";

/**
 * The app's Local Network answer: `allowed` or `denied` once the person
 * answered (the dialog or the switch in Privacy & Security), `not-asked`
 * before then, `unknown` where the rules can't be read, `unsupported` off
 * macOS.
 */
export type LocalNetworkAccess =
  | "allowed"
  | "denied"
  | "not-asked"
  | "unknown"
  | "unsupported";

/** The settings page where the person switches an app's Local Network access. */
export const LOCAL_NETWORK_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";

/**
 * The answer stored for `bundleId` in the rules file's bytes. Only the app's
 * own rule counts: its helpers have rules of their own that are never asked
 * about, and macOS decides a helper's connections by the app's.
 */
export function localNetworkAccessIn(
  bytes: Uint8Array,
  bundleId: string,
): LocalNetworkAccess {
  let objects: unknown;
  try {
    const top = readBinaryPlist(bytes);
    objects = isRecord(top) ? top.$objects : undefined;
  } catch {
    return "unknown";
  }
  if (!Array.isArray(objects)) {
    return "unknown";
  }
  const deref = (value: unknown): unknown =>
    value instanceof PlistUid ? objects[value.index] : value;
  for (const object of objects) {
    if (
      !isRecord(object) ||
      !("SigningIdentifier" in object) ||
      deref(object.SigningIdentifier) !== bundleId
    ) {
      continue;
    }
    const set = deref(object.MulticastPreferenceSet);
    const deny = deref(object.DenyMulticast);
    if (typeof set !== "boolean" || typeof deny !== "boolean") {
      return "unknown";
    }
    if (!set) {
      return "not-asked";
    }
    return deny ? "denied" : "allowed";
  }
  return "not-asked";
}

let cached: { access: LocalNetworkAccess; key: string } | undefined;

/**
 * The app's Local Network answer as the rules file stands, read again only
 * when the file changed since the last read.
 */
export async function readLocalNetworkAccess(
  bundleId: string,
): Promise<LocalNetworkAccess> {
  if (process.platform !== "darwin") {
    return "unsupported";
  }
  try {
    const stat = await fs.stat(LOCAL_NETWORK_RULES_PATH);
    const key = `${bundleId}:${stat.mtimeMs}:${stat.size}`;
    if (cached?.key === key) {
      return cached.access;
    }
    const access = localNetworkAccessIn(
      await fs.readFile(LOCAL_NETWORK_RULES_PATH),
      bundleId,
    );
    cached = { access, key };
    return access;
    // oxlint-disable-next-line studio/no-read-error-as-missing -- read only to show; any failure is "unknown", never a default written back
  } catch {
    return "unknown";
  }
}

/** A reference to another object in a keyed archive (`CF$UID`). */
class PlistUid {
  readonly index: number;
  constructor(index: number) {
    this.index = index;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads a binary property list (`bplist00`), the form macOS writes its
 * preferences in. Throws on anything malformed.
 */
function readBinaryPlist(bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
  if (header !== "bplist00" || bytes.length < 40) {
    throw new Error("not a binary property list");
  }
  const trailer = bytes.length - 32;
  const offsetSize = view.getUint8(trailer + 6);
  const refSize = view.getUint8(trailer + 7);
  const count = Number(view.getBigUint64(trailer + 8));
  const top = Number(view.getBigUint64(trailer + 16));
  const tableAt = Number(view.getBigUint64(trailer + 24));
  if (
    count > bytes.length ||
    top >= count ||
    tableAt + count * offsetSize > trailer
  ) {
    throw new Error("property list trailer out of range");
  }

  const uint = (at: number, size: number): number => {
    if (at + size > bytes.length) {
      throw new Error("property list read out of range");
    }
    let value = 0;
    for (let index = 0; index < size; index += 1) {
      value = value * 256 + view.getUint8(at + index);
    }
    return value;
  };
  const offsetOf = (ref: number) => {
    if (ref >= count) {
      throw new Error("property list reference out of range");
    }
    return uint(tableAt + ref * offsetSize, offsetSize);
  };

  const decoded = new Map<number, unknown>();
  const reading = new Set<number>();

  const read = (ref: number): unknown => {
    if (decoded.has(ref)) {
      return decoded.get(ref);
    }
    if (reading.has(ref)) {
      throw new Error("property list refers to itself");
    }
    reading.add(ref);
    const value = readAt(offsetOf(ref));
    reading.delete(ref);
    decoded.set(ref, value);
    return value;
  };

  /** A count in a marker's low nibble, or after it as an integer when the nibble is 0xF. */
  const lengthAt = (at: number, nibble: number): [number, number] => {
    if (nibble !== 0xf) {
      return [nibble, at + 1];
    }
    const marker = uint(at + 1, 1);
    if (marker >> 4 !== 0x1) {
      throw new Error("property list length is not an integer");
    }
    const size = 1 << (marker & 0xf);
    return [uint(at + 2, size), at + 2 + size];
  };

  const readAt = (at: number): unknown => {
    const marker = uint(at, 1);
    const kind = marker >> 4;
    const nibble = marker & 0xf;
    switch (kind) {
      case 0x0: {
        if (marker === 0x08) {
          return false;
        }
        if (marker === 0x09) {
          return true;
        }
        return null;
      }
      case 0x1: {
        const size = 1 << nibble;
        if (size === 8) {
          return Number(view.getBigInt64(at + 1));
        }
        return uint(at + 1, size);
      }
      case 0x2: {
        return nibble === 2 ? view.getFloat32(at + 1) : view.getFloat64(at + 1);
      }
      case 0x3: {
        return new Date((978_307_200 + view.getFloat64(at + 1)) * 1000);
      }
      case 0x4: {
        const [length, start] = lengthAt(at, nibble);
        return bytes.slice(start, start + length);
      }
      case 0x5: {
        const [length, start] = lengthAt(at, nibble);
        return new TextDecoder("latin1").decode(
          bytes.subarray(start, start + length),
        );
      }
      case 0x6: {
        const [length, start] = lengthAt(at, nibble);
        let text = "";
        for (let index = 0; index < length; index += 1) {
          text += String.fromCharCode(view.getUint16(start + index * 2));
        }
        return text;
      }
      case 0x8: {
        return new PlistUid(uint(at + 1, nibble + 1));
      }
      case 0xa:
      case 0xc: {
        const [length, start] = lengthAt(at, nibble);
        return Array.from({ length }, (_, index) =>
          read(uint(start + index * refSize, refSize)),
        );
      }
      case 0xd: {
        const [length, start] = lengthAt(at, nibble);
        const dict: Record<string, unknown> = {};
        for (let index = 0; index < length; index += 1) {
          const key = read(uint(start + index * refSize, refSize));
          if (typeof key !== "string") {
            throw new Error("property list key is not a string");
          }
          dict[key] = read(uint(start + (length + index) * refSize, refSize));
        }
        return dict;
      }
      default: {
        throw new Error(
          `unknown property list marker 0x${marker.toString(16)}`,
        );
      }
    }
  };

  return read(top);
}
