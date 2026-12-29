/**
 * Where an `<img>` in content this app did not write is allowed to point.
 *
 * One module because the answer is a question about the network rather than
 * about layout, and it is asked from more than one surface: markdown from the
 * agent, a `.md` file opened from this computer, the HTML a notebook cell
 * printed, a web-search card. Those surfaces do not want the same answer, but
 * they must not disagree by accident, which is what three separate
 * allow-lists were doing. Each one names the kinds it takes; the reading of a
 * source belongs here.
 *
 * A file on this computer is judged by its download mark (`fileImageKinds`):
 * one the person keeps as their own draws web images, and one that arrived
 * from the internet draws only what it carries. A file never has a web image
 * drawn by the renderer: main fetches it (`electron-main/lib/remote-images.ts`)
 * and serves it on the file's own channel URL, so the renderer's `img-src`
 * does not name the web.
 *
 * The renderer's own `img-src` (`content-security-policy.ts`) is the outer
 * bound on all of this. It is deliberately wider, because it also covers
 * chrome this app drew itself, so it can only ever be a backstop. Nothing here
 * may be relaxed on the grounds that the CSP would still catch it.
 */

import { photoIdOf } from "@instrument-org/shared";

/** What a source turns out to be, which is what a caller decides against. */
export type ImageSourceKind =
  /** A photo in the person's library (`photo-address.ts` in `shared`), which main reads from Photos. */
  | "photo"
  /** Bytes in the document. Reaching one sends nothing anywhere. */
  | "embedded"
  /** Anything else: plain http, a protocol-relative host, bytes that are not a picture. */
  | "rejected"
  /** A host on the allow-list below. Drawing one is a request that leaves the machine. */
  | "remote"
  /** A path, which the caller resolves to a file on this computer. */
  | "task-relative"
  /** Any other host over https, which only main ever fetches, and only for a file. */
  | "web";

// Hosts an image may be fetched from over the network.
//
// Exported for one reader only: the test pinning this list inside the
// renderer's `img-src`. A surface that admits the `remote` kind draws these
// images inline, so a host here that the CSP refuses draws as a broken image;
// the test fails the drift instead of a reader finding it. Every other caller
// asks `classifyImageSource`.
export const REMOTE_HOSTS = new Set(["github.com", "images.google.com"]);

// Subdomains, held apart from the exact hosts above because an image comes from
// `raw.githubusercontent.com` and never from the bare domain. Exported on the
// same terms as `REMOTE_HOSTS`.
export const REMOTE_HOST_SUFFIXES = [".github.com", ".githubusercontent.com"];

// An image type rather than the `data:` scheme whole, so the widest thing an
// untrusted document can put in an `<img>` is bytes a decoder will either read
// as a picture or refuse. An SVG among them runs nothing: a document loaded
// through `<img>` has no script execution.
const EMBEDDED_PREFIX = "data:image/";

/**
 * What kind of source this is, without deciding whether to draw it.
 *
 * Which host a source names is read from a parsed `hostname` rather than tested
 * against the source string, because a pattern matching the whole URL cannot
 * tell a host from a path: `https://evil.test/x.githubusercontent.com/p.png`
 * reads as the host it names instead of the path it is. Confining such a
 * pattern to the authority is not enough on its own either, since a query or a
 * fragment opens before the first slash does, and
 * `https://evil.test?a=.githubusercontent.com/p.png` walks past that too.
 * `hostname` is the one spelling of a host with nothing else in it to confuse.
 */
export function classifyImageSource(src: string | undefined): ImageSourceKind {
  const value = src?.trim();
  if (!value) {
    return "rejected";
  }

  // Before the path test below, which would otherwise read the leading slash of
  // `//host/pixel.png` as a path on this machine and let it past every kind --
  // the one source that could name any host at all.
  if (value.startsWith("//")) {
    return "rejected";
  }
  if (
    value.startsWith("/") ||
    value.startsWith("./") ||
    value.startsWith("../")
  ) {
    return "task-relative";
  }
  // Case-insensitively, since a scheme and a mime type both are, and the
  // browser that ends up decoding this makes no distinction either.
  if (value.toLowerCase().startsWith(EMBEDDED_PREFIX)) {
    return "embedded";
  }
  if (photoIdOf(value) !== undefined) {
    return "photo";
  }

  const url = parseUrl(value);
  if (!url) {
    return "rejected";
  }
  if (url.protocol === "https:" && url.hostname) {
    return isRemoteHost(url.hostname) ? "remote" : "web";
  }
  return "rejected";
}

/**
 * Whether a kind is one this surface takes, for a caller that read the kind
 * itself.
 *
 * `rejected` is never among them, so a caller cannot admit it by listing every
 * kind.
 *
 * Asked directly by a surface that resolves a source before drawing it, where
 * the kind is a fact about the source as authored and the resolved URL cannot
 * tell it: a path joined to the document's own origin and an origin the
 * document named itself arrive in the same shape.
 */
export function isImageKindAllowed(
  kind: ImageSourceKind,
  kinds: readonly ImageSourceKind[],
): boolean {
  return kind !== "rejected" && kinds.includes(kind);
}

/** Whether a source is one of the kinds this surface takes. */
export function isImageSourceAllowed(
  src: string | undefined,
  kinds: readonly ImageSourceKind[],
): boolean {
  return isImageKindAllowed(classifyImageSource(src), kinds);
}

/**
 * Markdown the agent wrote, or the user did.
 *
 * Every kind but `web`, because such a document is written for this reader: a
 * path it names is a file the task can reach, and a host it names is one the
 * allow-list already knows. Any other host stays out, since an agent steered
 * by what it read could carry data off in an image's URL, and the reply would
 * send it the moment it drew.
 * A photo in the person's library is drawn in these alone, never in a file on
 * the computer, which is written by anyone.
 */
export const MARKDOWN_IMAGE_KINDS = [
  "embedded",
  "photo",
  "remote",
  "task-relative",
] as const satisfies readonly ImageSourceKind[];

/**
 * What a file that arrived from the internet carries, whether as output or as
 * prose, and what a web-search card's scraped page carries.
 *
 * Embedded bytes and nothing else. A remote `<img src>` needs no script to
 * phone home -- opening the file is the request, which discloses an IP and
 * confirms the read, and inside a desktop app it can also probe hosts only this
 * machine can reach. A notebook's own pictures arrive base64-encoded in the
 * mime bundle, and its attachments are rewritten into the same shape before
 * they are rendered.
 */
export const UNTRUSTED_FILE_IMAGE_KINDS = [
  "embedded",
] as const satisfies readonly ImageSourceKind[];

/**
 * The same file, when its reader resolves a relative source against it.
 *
 * Prose no more trusted than the above, with the pictures in its own folder
 * added, which is what a report referencing the chart beside it is made of. A
 * relative source is safe on a different ground than the allow-list's: it
 * names no origin, so resolving it against the document's own URL can only
 * ever land on the origin the reader already opened the file from.
 *
 * That holds for the source as authored and not for what it resolves to, so a
 * surface passing this list must read the kind before it resolves anything.
 * `http://something.localhost:11434/probe` written into the file resolves to
 * the same shape a relative path does and is a host of the author's choosing;
 * it is judged as itself and gets the treatment above.
 */
export const UNTRUSTED_TASK_FILE_IMAGE_KINDS = [
  "embedded",
  "task-relative",
] as const satisfies readonly ImageSourceKind[];

/**
 * The kinds a file surface has main fetch rather than drawing them itself:
 * every host over https, the allow-list's included, since a file reaches
 * every host the same way.
 */
const FETCHED_IMAGE_KINDS = [
  "remote",
  "web",
] as const satisfies readonly ImageSourceKind[];

/** Whether a file surface draws this kind through main's fetch. */
export function isFetchedImageKind(kind: ImageSourceKind): boolean {
  return FETCHED_IMAGE_KINDS.some((fetched) => fetched === kind);
}

/**
 * Where an image in a file on this computer may point, by the file's download
 * mark (`files.downloadMark`, read in main), for every surface that draws one:
 * the Markdown editor, a `.md` preview, a notebook's cells and outputs.
 *
 * A file without the mark is the person's own notes, or a clone or an
 * unzipped folder: it draws web images over https, as other Markdown apps do,
 * fetched by main (`FETCHED_IMAGE_KINDS`), which reads the mark again itself.
 * One with the mark, or one whose mark is not known, gets the untrusted answer
 * above. `relative` is a surface that resolves a path against the file.
 */
export function fileImageKinds(
  mark: "marked" | "missing" | "unmarked" | undefined,
  { relative }: { relative: boolean },
): readonly ImageSourceKind[] {
  if (mark === "unmarked") {
    return relative
      ? UNMARKED_TASK_FILE_IMAGE_KINDS
      : UNMARKED_FILE_IMAGE_KINDS;
  }
  return relative
    ? UNTRUSTED_TASK_FILE_IMAGE_KINDS
    : UNTRUSTED_FILE_IMAGE_KINDS;
}

// One list per answer rather than one made per call, so a surface that
// memoizes on the list it was handed keeps what it drew.
const UNMARKED_FILE_IMAGE_KINDS = [
  ...UNTRUSTED_FILE_IMAGE_KINDS,
  ...FETCHED_IMAGE_KINDS,
] as const satisfies readonly ImageSourceKind[];
const UNMARKED_TASK_FILE_IMAGE_KINDS = [
  ...UNTRUSTED_TASK_FILE_IMAGE_KINDS,
  ...FETCHED_IMAGE_KINDS,
] as const satisfies readonly ImageSourceKind[];

function isRemoteHost(hostname: string): boolean {
  return (
    REMOTE_HOSTS.has(hostname) ||
    REMOTE_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  );
}

function parseUrl(src: string): undefined | URL {
  try {
    return new URL(src);
  } catch {
    return undefined;
  }
}
