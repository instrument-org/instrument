/**
 * The text of a Messages `attributedBody`: an `NSAttributedString` archived
 * as a typedstream, which is where Messages keeps a message's words when the
 * `text` column is empty, as it is for most messages on recent macOS.
 *
 * The string is the first `NSString` in the stream: its class name, a few
 * bytes of type information ending in `+` (a C string follows), then its
 * length as a typedstream integer and that many bytes of UTF-8. A length
 * below 0x81 is the byte itself; 0x81 is followed by a 16-bit length and
 * 0x82 by a 32-bit one, both little-endian.
 */

const CLASS_NAME = Buffer.from("NSString");

/** How far past the class name the `+` before the length may be. */
const MAX_TYPE_BYTES = 16;

/** The object replacement character Messages puts where an attachment sits. */
const ATTACHMENT_MARK = /\uFFFC/g;

/** The message's text, or null where the stream holds none this can read. */
export function attributedBodyText(body: Uint8Array): null | string {
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  const name = bytes.indexOf(CLASS_NAME);
  if (name === -1) {
    return null;
  }
  const after = name + CLASS_NAME.length;
  const plus = bytes.indexOf(0x2b, after);
  if (plus === -1 || plus - after > MAX_TYPE_BYTES) {
    return null;
  }
  const at = plus + 1;
  const lead = bytes[at];
  let length: number;
  let start: number;
  if (lead === undefined) {
    return null;
  }
  if (lead === 0x81) {
    if (at + 3 > bytes.length) {
      return null;
    }
    length = bytes.readUInt16LE(at + 1);
    start = at + 3;
  } else if (lead === 0x82) {
    if (at + 5 > bytes.length) {
      return null;
    }
    length = bytes.readUInt32LE(at + 1);
    start = at + 5;
  } else if (lead < 0x80) {
    length = lead;
    start = at + 1;
  } else {
    return null;
  }
  if (start + length > bytes.length) {
    return null;
  }
  return bytes
    .subarray(start, start + length)
    .toString("utf8")
    .replace(ATTACHMENT_MARK, "")
    .trim();
}
