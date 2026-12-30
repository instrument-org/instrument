// Adapted from
// https://github.com/sst/opencode/blob/dev/packages/opencode/src/tool/read.ts
import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { isBinaryFile } from "isbinaryfile";
import ms from "ms";
import { err, ok } from "neverthrow";
import { dedent, fork } from "radashi";
import { z } from "zod";

import { addLineNumbers } from "../lib/add-line-numbers";
import { cutNote } from "../lib/cut-note";
import { executeError } from "../lib/execute-error";
import { askForDownload, filePresence } from "../lib/workspace-files";
import { hostPathOf } from "../lib/workspace-fs-layout";
import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
} from "../schemas/cloud-service";
import { formatBytes } from "../lib/format-bytes";
import { getMimeType } from "../lib/get-mime-type";
import {
  cropRegion,
  describeImageSize,
  isReadableImage,
  previewImage,
  type RegionInput,
  RegionSchema,
  SUPPORTED_IMAGE_FORMATS,
} from "../lib/image-preview";
import { imageViewSize, PREVIEW_LIMITS } from "../lib/image-view-size";
import {
  canDecodeMedia,
  isCompleteImage,
  hasPdfEnds,
} from "../lib/probe-media";
import {
  exceedsDecodeBudget,
  MAX_DECODED_PIXELS,
  measureImage,
} from "../lib/render-image";
import {
  MAX_PAGE_PICTURES,
  parsePages,
  PDF_READ_TOKENS,
  pdfReadOutput,
  PdfReadSchema,
  readPdf,
  zoomPdfPage,
} from "../lib/pdf-pages/read-pdf";
import {
  isOfficeFile,
  OFFICE_READ_TOKENS,
  readOfficeFile,
} from "../lib/office-text/office-text";
import { roomForRead } from "../lib/room-for-read";
import { FFPROBE_COMMAND } from "../lib/shell-commands/ffprobe";
import { systemNote } from "../model-text/notes/system-note";
import { SANDBOX_MAX_BYTES } from "../lib/shell-fs";
import { bytesSource, fileSource, readTextPage } from "../lib/text-page";
import {
  type FileHandle,
  isMissing,
  isTooLarge,
  sessionToolFs,
  type ToolFs,
} from "../lib/tool-fs";
import {
  repoInstructionsForFile,
  RepoInstructionsSchema,
} from "../lib/repo-instructions";
import { repoInstructionsNote } from "../model-text/notes/repo-instructions-model-text";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { TOOL_NAMES } from "./name";

const DEFAULT_READ_LIMIT = 2000;
const DIRECTORY_LISTING_LIMIT = 200;
// How much is shown of a line too long for a page of its own.
const CUT_LINE_LENGTH = 2000;
// Roughly 11,600 tokens of source, or 17,700 of JSON or YAML.
const MAX_BYTES = 50 * 1024;
/** The largest file read whole; a larger one is read a chunk at a time. */
const WHOLE_READ_BYTES = 1024 * 1024;

const INPUT_PARAMS = {
  filePath: "filePath",
  limit: "limit",
  offset: "offset",
  pages: "pages",
  region: "region",
} as const;

type MediaFileState = "audio" | "image" | "video";

/**
 * Whether a rectangle names a place, judged without knowing the image.
 *
 * The full judgment needs the pixel space the model was shown and so belongs
 * in `cropRegion`. This is the part of it available before a file has been read
 * at all, and it exists for one case: a model that fills the parameter in on
 * every `read_file` call reaches text files too, and a note about a rectangle
 * it did not mean would only be noise on that read.
 */
function aimsSomewhere(region: RegionInput) {
  return !(
    region.x1 === 0 &&
    region.y1 === 0 &&
    region.x2 <= 1 &&
    region.y2 <= 1
  );
}

const MEDIA_CONFIG: Record<
  MediaFileState,
  {
    feature: AIGatewayModel.ModelFeatures;
    label: string;
    maxSize: number;
    /** What to do instead, told to a model that cannot take this kind of file. */
    unreadableHint: string;
  }
> = {
  audio: {
    feature: "inputAudio",
    label: "Audio",
    maxSize: 10 * 1024 * 1024,
    unreadableHint:
      "To get at what is said in it, transcribe it to text (the `local-ml` skill does speech-to-text) and read the transcript.",
  },
  image: {
    feature: "inputImage",
    label: "Image",
    // Providers cap a single image around 5 MB encoded, but an image over
    // that no longer has to be refused: outgoing images are resized to the
    // provider's budget on the way out (`normalize-model-images.ts`), which
    // brings a large photo or scan under the cap on its own. So this bounds
    // only how much is base64'd. What a decode would cost
    // is a separate question that bytes cannot answer -- see
    // `MAX_DECODED_PIXELS`.
    maxSize: 50 * 1024 * 1024,
    unreadableHint:
      "Work from what command-line tools can tell about it, such as its dimensions and metadata.",
  },
  video: {
    feature: "inputVideo",
    label: "Video",
    maxSize: 10 * 1024 * 1024,
    unreadableHint:
      "Extract what you need from it with command-line tools: still frames as images, the audio as a transcript.",
  },
};

/** The largest PDF read. */
const MAX_PDF_BYTES = 50 * 1024 * 1024;

const MEDIA_KINDS: { plural: string; state: MediaFileState }[] = [
  { plural: "images", state: "image" },
  { plural: "audio files", state: "audio" },
  { plural: "video files", state: "video" },
];

/**
 * Which media the active model can be shown, since the rest reach it as
 * nothing. A PDF reaches every model: as text, and as pictures where it takes
 * them.
 */
function describeReadableMedia(model: AIGatewayModel.Type) {
  const [readable, unreadable] = fork(MEDIA_KINDS, ({ state }) =>
    model.features.includes(MEDIA_CONFIG[state].feature),
  );
  const seesPages = model.features.includes("inputImage");
  const canRead = [
    ...readable.map(({ plural }) => plural),
    seesPages ? "PDFs" : "the text of PDFs",
    "Word, PowerPoint and Excel files",
  ];
  const cannotRead =
    unreadable.length > 0
      ? `This model cannot take ${new Intl.ListFormat("en", { type: "disjunction" }).format(unreadable.map(({ plural }) => plural))} as input, in any format: get at what they hold with other tools instead, such as a transcript of audio.`
      : "";
  return [
    `You can read ${new Intl.ListFormat("en").format(canRead)} by using this tool.`,
    seesPages
      ? `Open a PDF here to answer from it: you get its text and a picture of each page, up to ${MAX_PAGE_PICTURES} at a time.`
      : "",
    "Open a .docx, .pptx or .xlsx here first, before any skill or script, to answer from it: one read gives its text with tables, tracked changes, comments, text boxes, speaker notes, formulas, cell colors and what is hidden, and says what it left out.",
    cannotRead,
  ]
    .filter(Boolean)
    .join(" ");
}

async function handleMediaFile({
  fileBytes,
  fixedPath,
  hostPath,
  mimeType,
  model,
  modifiedAt,
  readWhole,
  region,
  signal,
  state,
}: {
  /** The file's size on disk, checked before any of it is read whole. */
  fileBytes: number;
  fixedPath: string;
  /** Where the file is on the disk, for `ffprobe`, which reads it itself. */
  hostPath: () => Promise<string>;
  mimeType: string;
  model: AIGatewayModel.Type;
  modifiedAt: number;
  readWhole: () => Promise<Buffer>;
  region?: RegionInput;
  signal: AbortSignal;
  state: MediaFileState;
}) {
  const config = MEDIA_CONFIG[state];

  // Checked before size or format, since no size or format of the file reaches
  // a model without the input: read anyway, it would be dropped on the way out
  // (`filter-unsupported-media.ts`), and every conversion tried in between is
  // wasted.
  if (!model.features.includes(config.feature)) {
    return executeError(
      [
        `This model cannot take ${config.label.toLowerCase()} input, so reading \`${fixedPath}\` would show it nothing, in this format or any other.`,
        config.unreadableHint,
      ].join(" "),
    );
  }

  if (fileBytes > config.maxSize) {
    return executeError(
      [
        `${config.label} file too large: ${fixedPath}`,
        `(${formatBytes(fileBytes)}, max ${formatBytes(config.maxSize)}).`,
        "You can use command-line tools or scripts to compress or convert the file to reduce its size.",
      ].join(" "),
    );
  }

  const fileData = await readWhole();

  if (state !== "image") {
    // Same reason images are checked: these go out as media with nothing but a
    // size cap between them and the provider, so a half-downloaded video ends
    // the conversation the way a corrupt image used to.
    if (!(await canDecodeMedia({ absolutePath: await hostPath(), signal }))) {
      return ok({
        filePath: fixedPath,
        mimeType,
        modifiedAt,
        reason: "undecodable-media" as const,
        state: "unsupported-format" as const,
      });
    }

    return ok({
      base64Data: fileData.toString("base64"),
      filePath: fixedPath,
      mimeType,
      modifiedAt,
      state,
    });
  }

  const size = measureImage(fileData);
  const target = size && imageViewSize({ ...size, limits: PREVIEW_LIMITS });

  // Report what the bytes are, not what the name claims. `getMimeType` reads
  // the extension, and a downloaded `.jpg` that is really a PNG would otherwise
  // be announced as a JPEG -- a contradiction the provider rejects, on content
  // already written to disk and replayed every turn after.
  const sniffedMimeType = size?.mediaType ?? mimeType;

  if (!size || !target) {
    // Nothing could read these bytes as an image. Say so rather than handing
    // them on: the send would be rejected for content that is already saved and
    // replayed on every later turn.
    return ok({
      filePath: fixedPath,
      mimeType,
      modifiedAt,
      reason: "undecodable-image" as const,
      state: "unsupported-format" as const,
    });
  }

  if (exceedsDecodeBudget(size)) {
    // Ahead of the completeness check below, which a file this size would also
    // fail: what makes it dangerous is the dimensions it declares, and that is
    // what the message needs to name.
    //
    // Refused before it enters the transcript, not just before it is rendered:
    // once the part is saved, every later turn hands the same declared
    // dimensions to the resize pass and pays for the attempt again.
    return ok({
      filePath: fixedPath,
      mimeType: sniffedMimeType,
      modifiedAt,
      reason: "image-too-large" as const,
      state: "unsupported-format" as const,
    });
  }

  if (!isCompleteImage(fileData, size.mediaType)) {
    // The header parsed over data that stops early. Reported apart from
    // `undecodable-image` because the two call for opposite responses: this one
    // is unrecoverable and the other may just be a mislabelled format. Matters
    // most for an image inside the preview budget, which is passed through byte
    // for byte and so is never decoded anywhere else on the way out.
    return ok({
      filePath: fixedPath,
      mimeType: sniffedMimeType,
      modifiedAt,
      reason: "truncated-image" as const,
      state: "unsupported-format" as const,
    });
  }

  // The preview is produced here, so the dimensions announced below are measured
  // from the bytes that go with them rather than predicted for bytes something
  // else will render later. Two things used to break that agreement: the send-time
  // resize ran against whichever model was active by then, and it could shrink
  // below its own target to fit the byte cap while the text still named the
  // target. Neither can happen to a size read off the result.
  const preview = await previewImage({ fileData, signal, size, target });
  if (preview.isErr()) {
    return err(preview.error);
  }
  const {
    bytes: previewBytes,
    mediaType: previewMediaType,
    view,
  } = preview.value;

  const dimensions = {
    height: size.height,
    viewHeight: view.height,
    viewWidth: view.width,
    width: size.width,
  };

  if (!region) {
    return ok({
      base64Data: previewBytes.toString("base64"),
      filePath: fixedPath,
      mimeType: previewMediaType,
      modifiedAt,
      state,
      ...dimensions,
    });
  }

  const cropped = await cropRegion({
    fileData,
    limits: PREVIEW_LIMITS,
    region,
    signal,
    size,
    view,
  });
  if (cropped.isErr()) {
    return err(cropped.error);
  }

  if (cropped.value.state === "ignored") {
    // The whole image, which is what a rectangle naming no place and one naming
    // the entire picture both amount to. It goes back with the rectangle that
    // was asked for, so the answer says which read this was rather than looking
    // like a read that never mentioned a region.
    return ok({
      base64Data: previewBytes.toString("base64"),
      filePath: fixedPath,
      mimeType: previewMediaType,
      modifiedAt,
      regionIgnored: cropped.value.reason,
      requestedRegion: cropped.value.asked,
      state,
      ...dimensions,
    });
  }

  return ok({
    ...dimensions,
    base64Data: cropped.value.rendered.bytes.toString("base64"),
    filePath: fixedPath,
    mimeType: cropped.value.rendered.mediaType,
    modifiedAt,
    region: cropped.value.region,
    renderedHeight: cropped.value.rendered.height,
    renderedWidth: cropped.value.rendered.width,
    requestedRegion: cropped.value.asked,
    state,
  });
}

/** A PDF's text and pages, or one part of one page magnified. */
async function readPdfFile({
  fileBytes,
  fixedPath,
  mimeType,
  model,
  modifiedAt,
  pages,
  readWhole,
  region,
  room,
  signal,
}: {
  fileBytes: number;
  fixedPath: string;
  mimeType: string;
  model: AIGatewayModel.Type;
  modifiedAt: number;
  /** Which pages were asked for, as typed. */
  pages: string | undefined;
  readWhole: () => Promise<Buffer>;
  region: RegionInput | undefined;
  /** Tokens the read may take, at most `wanted`. */
  room: (wanted: number) => Promise<number>;
  signal: AbortSignal;
}) {
  if (fileBytes > MAX_PDF_BYTES) {
    return executeError(
      `PDF too large: ${fixedPath} (${formatBytes(fileBytes)}, max ${formatBytes(MAX_PDF_BYTES)}). Take the pages you need into a file of their own with \`darkline pages\`, or read its text with \`darkline text\`.`,
    );
  }
  const typed = pages?.trim() ?? "";
  const asked = typed === "" ? undefined : parsePages(typed);
  if (typed !== "" && asked === undefined) {
    return executeError(
      `\`${INPUT_PARAMS.pages}\` names pages by number, as "3", "11-20" or "3,5,8-10", and "${typed}" doesn't.`,
    );
  }
  const pdf = await readWhole();
  const textOnly = !model.features.includes("inputImage");
  const onePage =
    asked?.length === 1 && asked[0]?.first === asked[0]?.last
      ? asked[0]?.first
      : undefined;

  try {
    if (region && aimsSomewhere(region) && !textOnly) {
      if (onePage === undefined && typed !== "") {
        return executeError(
          `\`${INPUT_PARAMS.region}\` magnifies part of one page: name that page alone in \`${INPUT_PARAMS.pages}\`.`,
        );
      }
      const zoomed = await zoomPdfPage({
        page: onePage ?? 1,
        pdf,
        region,
        signal,
      });
      if (zoomed?.isErr()) {
        return err(zoomed.error);
      }
      const crop = zoomed?.isOk() ? zoomed.value : undefined;
      if (crop) {
        return ok({
          base64Data: crop.rendered.bytes.toString("base64"),
          filePath: fixedPath,
          height: crop.view.height,
          mimeType: crop.rendered.mediaType,
          modifiedAt,
          pdfPage: crop.page,
          pdfPageCount: crop.pageCount,
          region: crop.region,
          renderedHeight: crop.rendered.height,
          renderedWidth: crop.rendered.width,
          requestedRegion: crop.asked,
          state: "image" as const,
          width: crop.view.width,
        });
      }
      // It named no part of the page: the page is read as usual.
    }

    const result = await readPdf({
      asked,
      endMissing: !hasPdfEnds(pdf),
      pdf,
      room: await room(PDF_READ_TOKENS),
      signal,
      textOnly,
    });
    switch (result.state) {
      case "locked": {
        return executeError(
          `\`${fixedPath}\` is locked with a password. Ask the user for the password, then unlock a copy with \`darkline decrypt\` and read that.`,
        );
      }
      case "no-such-page": {
        return executeError(
          `\`${fixedPath}\` has ${result.pageCount} ${result.pageCount === 1 ? "page" : "pages"}, so there is no page ${typed}.`,
        );
      }
      case "read": {
        const lines = result.content.split("\n").length;
        return ok({
          content: result.content,
          displayedLines: lines,
          filePath: fixedPath,
          hasMoreLines: false,
          modifiedAt,
          offset: 1,
          pdf: result.read,
          state: "exists" as const,
          totalLines: lines,
          truncatedByBytes: false,
        });
      }
      case "unreadable": {
        return ok({
          filePath: fixedPath,
          mimeType,
          modifiedAt,
          reason: "undecodable-pdf" as const,
          state: "unsupported-format" as const,
        });
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    return executeError(
      `\`${fixedPath}\` could not be read as a PDF: ${error instanceof Error ? error.message : String(error)}. Try its text with \`darkline text\`, or one page of it with \`darkline render\`.`,
    );
  }
}

/** What a Word, PowerPoint or Excel file says, as text. */
async function readOffice({
  bytes,
  fixedPath,
  input,
  modifiedAt,
  room,
  signal,
}: {
  bytes: Buffer;
  fixedPath: string;
  input: { limit?: number; offset?: number; pages?: string };
  modifiedAt: number;
  room: (wanted: number) => Promise<number>;
  signal: AbortSignal;
}) {
  const typed = input.pages?.trim() ?? "";
  const ranges = typed === "" ? undefined : parsePages(typed);
  if (typed !== "" && ranges === undefined) {
    return executeError(
      `\`${INPUT_PARAMS.pages}\` names slides by number, as "3", "11-20" or "3,5,8-10", and "${typed}" doesn't.`,
    );
  }
  const read = await readOfficeFile({
    bytes,
    filePath: fixedPath,
    limit: input.limit,
    offset: input.offset,
    room: await room(OFFICE_READ_TOKENS),
    signal,
    slides: ranges && { ranges, typed },
  });
  if ("refused" in read) {
    return executeError(read.refused);
  }
  const lines = read.content.split("\n").length;
  return ok({
    content: read.content,
    displayedLines: lines,
    filePath: fixedPath,
    hasMoreLines: false,
    modifiedAt,
    office: { summary: read.summary },
    offset: 1,
    state: "exists" as const,
    totalLines: lines,
    truncatedByBytes: false,
  });
}

/** The bytes at the head of a file that tell text from binary. */
const BINARY_SNIFF_BYTES = 1024;

/** Whether a MIME type names a kind of media `read_file` shows the model. */
function isMediaType(mimeType: string) {
  return (
    isReadableImage(mimeType) ||
    mimeType === "application/pdf" ||
    mimeType.startsWith("audio/") ||
    mimeType.startsWith("video/")
  );
}

/** The UTF-16 a file's byte order mark names, if it names one. */
function utf16Encoding(head: Buffer) {
  if (head[0] === 0xfe && head[1] === 0xff) {
    return "utf-16be";
  }
  // FF FE 00 00 is UTF-32's mark, which this leaves as it was.
  if (
    head[0] === 0xff &&
    head[1] === 0xfe &&
    !(head[2] === 0 && head[3] === 0)
  ) {
    return "utf-16le";
  }
  return undefined;
}

/**
 * What a read of a file shows: its text, a page at a time, or the media or
 * refusal its bytes call for.
 */
async function readOpenedFile({
  displayPath,
  files,
  input,
  model,
  modifiedAt,
  opened,
  repoInstructions,
  room,
  signal,
  target,
}: {
  displayPath: string;
  files: ToolFs;
  input: {
    limit?: number;
    offset?: number;
    pages?: string;
    region?: RegionInput;
  };
  model: AIGatewayModel.Type;
  modifiedAt: number;
  /**
   * The whole file, when it was small enough to read whole, or else the
   * file open for reading.
   */
  opened: { bytes: Buffer } | { handle: FileHandle };
  /** The instructions of the repository the file is in, for a result to carry. */
  repoInstructions: () => ReturnType<typeof repoInstructionsForFile>;
  /** Tokens a read may take of the chat's room, at most `wanted`. */
  room: (wanted: number) => Promise<number>;
  signal: AbortSignal;
  target: string;
}) {
  const { region } = input;
  // A rectangle has nothing to crop in any other kind of file, and a model
  // that sends one there is nearly always filling the parameter in rather
  // than aiming it, so the file is read as usual and the result says so.
  const regionIgnored =
    region && aimsSomewhere(region) && !isReadableImage(getMimeType(target))
      ? ("not-an-image" as const)
      : undefined;

  // Read at most once: a handle's next `readFile` starts where this one ended.
  let read: Promise<Buffer> | undefined;
  const whole = () =>
    (read ??=
      "bytes" in opened
        ? Promise.resolve(opened.bytes)
        : opened.handle.readFile());
  const source =
    "bytes" in opened
      ? bytesSource(opened.bytes)
      : await fileSource(opened.handle);
  const head = Buffer.from(await source.read(0, BINARY_SNIFF_BYTES));
  if (isOfficeFile(target, head)) {
    return readOffice({
      bytes: await whole(),
      fixedPath: displayPath,
      input,
      modifiedAt,
      room,
      signal,
    });
  }
  // isBinaryFile looks at no more than the first 512 bytes.
  if (!(await isBinaryFile(head))) {
    // UTF-16 is read whole and paged as UTF-8, since the pager finds lines
    // by their newline byte. It is rare, and Windows tools write it with
    // the mark that names it.
    const utf16 = utf16Encoding(head);
    const text =
      utf16 === undefined
        ? source
        : bytesSource(
            Buffer.from(new TextDecoder(utf16).decode(await whole()), "utf8"),
          );
    let limit = input.limit ?? DEFAULT_READ_LIMIT;
    if (limit <= 0) {
      limit = DEFAULT_READ_LIMIT;
    }
    const page = await readTextPage(text, {
      limit,
      maxBytes: MAX_BYTES,
      cutLineLength: CUT_LINE_LENGTH,
      offset: Math.max(1, input.offset ?? 1),
      signal,
    });
    return ok({
      content: page.lines.join("\n"),
      ...(page.cutLines.length > 0 && { cutLines: page.cutLines }),
      displayedLines: page.lines.length,
      filePath: displayPath,
      hasMoreLines: page.hasMoreLines,
      modifiedAt,
      offset: page.offset,
      ...(regionIgnored && { regionIgnored }),
      state: "exists" as const,
      totalLines: page.totalLines,
      truncatedByBytes: page.truncatedByBytes,
      // An empty file is answered in one line, which has no place for them.
      ...(page.lines.join("") !== "" && (await repoInstructions())),
    });
  }

  const named = getMimeType(target);
  // A name that says no kind of media, as with no extension, leaves the
  // bytes to say whether they are an image: all of them where an image that
  // size could be shown, and the start of a larger file.
  const mimeType = isMediaType(named)
    ? named
    : (measureImage(
        source.size > MEDIA_CONFIG.image.maxSize
          ? Buffer.from(await source.read(0, WHOLE_READ_BYTES))
          : await whole(),
      )?.mediaType ?? named);
  const media = {
    fileBytes: source.size,
    fixedPath: displayPath,
    hostPath: () => files.hostPath(target),
    mimeType,
    model,
    modifiedAt,
    readWhole: whole,
    signal,
  };

  if (isReadableImage(mimeType)) {
    return handleMediaFile({ ...media, region, state: "image" });
  }

  if (mimeType === "application/pdf") {
    return readPdfFile({ ...media, pages: input.pages, region, room });
  }

  if (mimeType.startsWith("audio/")) {
    return handleMediaFile({ ...media, state: "audio" });
  }

  if (mimeType.startsWith("video/")) {
    return handleMediaFile({ ...media, state: "video" });
  }

  return ok({
    filePath: displayPath,
    mimeType,
    modifiedAt,
    reason: "binary-file" as const,
    state: "unsupported-format" as const,
  });
}

/** A cloud service by the name people know it by, as the start of a sentence. */
function serviceName(service: CloudService | undefined): string {
  return service === undefined || service === "other"
    ? "Its cloud service"
    : CLOUD_SERVICE_NAMES[service];
}

const readFileCapability = defineCapability({
  input: z.object({
    [INPUT_PARAMS.filePath]: z.string().meta({
      description: `Path to the file to read, relative to your work folder or the full path of a file in one of the user's folders`,
    }),
    [INPUT_PARAMS.limit]: z
      .number()
      .optional()
      .meta({
        description: `The number of lines to read (defaults to ${DEFAULT_READ_LIMIT})`,
      }),
    [INPUT_PARAMS.offset]: z.number().optional().meta({
      description:
        "The line number to start reading from (1-based, defaults to 1)",
    }),
    [INPUT_PARAMS.pages]: z
      .string()
      .optional()
      .meta({
        description: `PDFs and PowerPoint files only. The pages or slides to read, as "3", "11-20" or "3,5,8-10" (defaults to all of them, as text, with pictures of a PDF's first ${MAX_PAGE_PICTURES})`,
      }),
    [INPUT_PARAMS.region]: RegionSchema.optional().meta({
      description:
        "Images, and one page of a PDF named in `pages`. Two opposite corners of a rectangle, in the pixel space the image was shown to you at -- the first size the read states, which for a large file is smaller than the file's own dimensions on disk (origin at the top-left, x right, y down). Not the file's dimensions, and not the pixel space of a magnified crop from an earlier read. Returns that region cropped from the full-resolution file and magnified.",
    }),
  }),
  name: "files.read",
  summary: "Reads a file in the work folder or one of the user's folders.",
  surfaces: {
    tool: {
      description: ({ model }) => dedent`
    Reads a file from your work folder, or from one of the user's folders.

    Usage:
    - The ${INPUT_PARAMS.filePath} parameter must be a path relative to your work folder, or the full path of a file in one of the user's folders. E.g. ./research/notes.md
    - By default, it reads up to ${DEFAULT_READ_LIMIT} lines starting from the beginning of the file, and at most ${formatBytes(MAX_BYTES)} of content -- whichever limit is reached first. A long file therefore often stops well before ${DEFAULT_READ_LIMIT} lines; the output says where it stopped and which limit applied.
    - You can optionally specify a line ${INPUT_PARAMS.offset} and ${INPUT_PARAMS.limit} (especially handy for long files), but it's recommended to read the whole file by not providing these parameters.
    - When using ${INPUT_PARAMS.limit}, avoid using too small of a limit (< 100), which can lead to tons of tokens being used.
    - Lines are shown whole. Only a line longer than ${formatBytes(MAX_BYTES)} on its own is cut, to its first ${CUT_LINE_LENGTH} characters, and the output says which.
    - Results are returned using cat -n format, with line numbers starting at the ${INPUT_PARAMS.offset} or 1.
    - If you read a file that exists but has empty contents you will receive a system reminder warning in place of file contents.
    - ${describeReadableMedia(model)}
    - Reading an image tells you the size you are shown it at, and, when the file is too large to render whole, the larger dimensions it has on disk.
    - Seeing an image is not the same as reading it: small text, closely spaced lines, and dense chart or table values are unreliable at whole-image scale, and a confident first impression of one is often simply wrong. So when an answer turns on a detail that small -- a chart label, a value in a dense table, which of two lines sits higher, text in a screenshot -- read the image again with ${INPUT_PARAMS.region} set to the corners of the area in question. It comes back cropped from the full-resolution file and magnified, so what was a few pixels becomes legible. Coordinates are pixels in the space the image was shown to you at, which is the first size the read states and is smaller than the file's own dimensions whenever the file is large. Never the file's dimensions, and never pixels in a magnified crop you got back. To narrow further, give a smaller rectangle in those same shown-at coordinates; each response repeats the rectangle it used, so subdivide that. Trust what you read magnified over your first impression of the whole image.
  `,
      execute: async ({
        input,
        messageId,
        partId,
        model,
        sessionId,
        signal,
        chatId,
      }) => {
        const files = await sessionToolFs({
          chatId,
          maxFileReadSize: WHOLE_READ_BYTES,
          partId,
          sessionId,
          signal,
        });
        const typed = files.resolve(input.filePath);
        if (typed.isErr()) {
          return err(typed.error);
        }
        const target = await files.existing(typed.value);
        const displayPath = files.shown(target);

        // What is there, to tell a folder from a file; the read below is what
        // the rules are asked of, as they are of `cat`.
        const stats = await files.fs.stat(target).catch(() => undefined);
        if (stats?.isDirectory) {
          try {
            const { entries, total } = await files.list(
              target,
              DIRECTORY_LISTING_LIMIT,
            );
            return ok({
              entries,
              filePath: displayPath,
              state: "is-directory" as const,
              total,
              truncated: total > entries.length,
            });
          } catch (error) {
            return files.failure(error, target);
          }
        }

        // A file a cloud service keeps by name only is never read here, which
        // would hold the tool until the download ends: once the rules allow
        // the read (an open reads nothing), its download is asked for and the
        // agent told to come back. Nothing at a path in a synced folder may
        // only not have arrived yet.
        const hostPath = await files
          .hostPath(target)
          .catch(() => hostPathOf(target));
        const presence = stats?.isDirectory
          ? undefined
          : await filePresence(hostPath).catch(() => undefined);
        if (presence?.kind === "in-cloud") {
          const handle = await files.open(target);
          if (handle.isErr()) {
            return err(handle.error);
          }
          await handle.value.close();
          askForDownload(hostPath);
          return executeError(
            `File \`${displayPath}\` isn't downloaded to this computer yet. ${serviceName(presence.service)} is downloading it now. Try again shortly.`,
          );
        }

        // A file past what is read whole is opened, once the rules have
        // allowed the read, and its text read a chunk at a time: read_file
        // runs on the thread every chat runs on, where a large file read,
        // decoded and split whole holds every chat.
        let opened: { bytes: Buffer } | { handle: FileHandle };
        try {
          const bytes = await files.fs.readFileBuffer(target);
          opened = {
            bytes: Buffer.from(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength,
            ),
          };
        } catch (error) {
          if (isMissing(error) && presence?.kind === "not-arrived") {
            return executeError(
              `File \`${displayPath}\` isn't on this computer. It's in a folder ${serviceName(presence.service)} syncs, and may not have synced yet.`,
            );
          }
          if (isMissing(error)) {
            return ok({
              filePath: displayPath,
              state: "does-not-exist" as const,
              suggestions: await files.similar(target),
            });
          }
          if (!isTooLarge(error)) {
            return files.failure(error, target);
          }
          const handle = await files.open(target);
          if (handle.isErr()) {
            return err(handle.error);
          }
          if ((await handle.value.stat()).size > SANDBOX_MAX_BYTES) {
            // The limit of every other read, which the error names.
            await handle.value.close();
            return files.failure(error, target);
          }
          opened = { handle: handle.value };
        }

        try {
          return await readOpenedFile({
            displayPath,
            files,
            input,
            model,
            modifiedAt: (
              stats ?? (await files.fs.stat(target))
            ).mtime.getTime(),
            opened,
            room: (wanted) =>
              roomForRead({
                chatId,
                messageId,
                model,
                partId,
                sessionId,
                wanted,
              }),
            repoInstructions: async () =>
              repoInstructionsForFile(
                { chatId, messageId, model, partId, sessionId },
                await files.hostPath(target),
              ),
            signal,
            target,
          });
        } finally {
          if ("handle" in opened) {
            await opened.handle.close();
          }
        }
      },
      readOnly: true,
      // A long PDF of scans is the slowest read: its text, then its pictures.
      timeoutMs: () => ms("45 seconds"),
      toModelOutput: ({ output }) => {
        if (output.state === "does-not-exist") {
          const suggestionText =
            output.suggestions.length > 0
              ? `\n\nDid you mean one of these?\n${output.suggestions.join("\n")}`
              : "";

          return {
            type: "error-text",
            value: `File \`${output.filePath}\` does not exist${suggestionText}`,
          };
        }

        if (output.state === "is-directory") {
          const listing =
            output.entries.length > 0 ? output.entries.join("\n") : "(empty)";
          const truncationNote = output.truncated
            ? `\n\n(${cutNote({
                rest: `\`ls\` in ${TOOL_NAMES.bash} lists them all.`,
                shown: output.entries.length,
                total: output.total,
                what: "entries",
              })})`
            : "";
          return {
            type: "text",
            value: `${output.filePath} is a directory, not a file. Here are its contents:\n\n${listing}${truncationNote}`,
          };
        }

        if (output.state === "unsupported-format") {
          // Two failures that look alike and call for opposite responses. These
          // bytes announced themselves as an image and then stopped early. A
          // message that names a remedy is read as an instruction to attempt it, so
          // naming one that cannot work here leaves the agent an unbounded errand.
          // See docs/findings/tool-errors-that-invite-repair-loops.md.
          //
          // How final that is depends on the format, and saying otherwise would cap
          // a capable model for the convenience of bounding a careless one. JPEG is
          // decoded in scanlines, so the part that arrived still renders -- a
          // truncated JPEG really does give back the top of the picture. PNG and
          // WebP put their pixels in one compressed stream, and a partial copy
          // decodes to nothing at all.
          if (output.reason === "truncated-image") {
            const salvageable = output.mimeType === "image/jpeg";
            return {
              type: "error-text",
              value: [
                `${output.filePath} is a truncated image: it declares its format and size, then ends before its data does.`,
                "The missing bytes cannot be reconstructed by any tool.",
                salvageable
                  ? "A JPEG decodes top to bottom, so the part that did arrive is still renderable: if what you need is near the top, one attempt at decoding it is worth making."
                  : "This format stores its pixels as a single compressed stream, so a partial copy decodes to nothing -- converting it, or opening it with ffmpeg or Python, cannot change that.",
                "Do not make more than that one attempt, and do not read this file again. Report that it is unusable and say where it came from, so whoever can replace it knows which step to repeat.",
              ].join(" "),
            };
          }

          // Whereas these bytes are not recognizable as an image at all, which is
          // as likely to be a name that lies about its contents as a damaged file.
          // Here identifying the real format is worth a look.
          if (output.reason === "undecodable-image") {
            return {
              type: "error-text",
              value: [
                `Cannot read \`${output.filePath}\` as an image: nothing identifies these bytes as one.`,
                "It may be a different format under an image's name, or not an image at all.",
                `Identify it once with \`${FFPROBE_COMMAND.name} -v error -show_format -show_streams -of json ${shellQuoted(output.filePath)}\` or \`file\`.`,
                "If it is a format that converts, convert it and read the result; if it is not, reading this file again gives the same answer.",
              ].join(" "),
            };
          }

          if (output.reason === "image-too-large") {
            return {
              type: "error-text",
              value: [
                `${output.filePath} declares more than ${MAX_DECODED_PIXELS / 1_000_000} megapixels, too large to decode.`,
                "Downscale it first, then read the smaller copy.",
              ].join(" "),
            };
          }

          // An image can say which of the two failures it hit, because a trailer
          // marker settles it. A container cannot: ffprobe refusing to parse one
          // means either the download stopped early or the bytes were never that
          // format, and nothing cheap tells them apart. So this keeps the one
          // useful step and bounds it, rather than the open-ended "convert it
          // before reading" the image path had to drop.
          if (output.reason === "undecodable-media") {
            const mimeInfo = output.mimeType ? ` (${output.mimeType})` : "";
            return {
              type: "error-text",
              value: [
                `Cannot decode \`${output.filePath}\`${mimeInfo}: it is either incomplete or not the format its name claims.`,
                `Identify it once with \`${FFPROBE_COMMAND.name} -v error -show_format -show_streams -of json ${shellQuoted(output.filePath)}\`.`,
                "If that names a format, converting it is worth one attempt; if it reports a truncated or unknown stream, the data is missing and no conversion will recover it.",
                "Either way, do not read this file again. Report that it is unusable and say where it came from, so whoever can replace it knows which step to repeat.",
              ].join(" "),
            };
          }

          if (output.reason === "undecodable-pdf") {
            return {
              type: "error-text",
              value: [
                `Cannot read \`${output.filePath}\` as a PDF.`,
                "No PDF page could be found in it, so it is cut short, damaged, or not a PDF at all.",
                "Fetch it again or convert it before reading.",
              ].join(" "),
            };
          }

          // Only in a read by a build that converted no formats itself.
          if (output.reason === "unsupported-image-format") {
            const supportedFormatsText = SUPPORTED_IMAGE_FORMATS.map(
              (format) => `'${format}'`,
            ).join(", ");
            const mimeInfo = output.mimeType ? ` (${output.mimeType})` : "";
            return {
              type: "error-text",
              value: [
                `Unsupported image format: \`${output.filePath}\`${mimeInfo}.`,
                `Input should be ${supportedFormatsText}.`,
                "Please convert the image to a supported format before reading.",
              ].join(" "),
            };
          }

          const mimeTypeInfo = output.mimeType
            ? ` (${output.mimeType})`
            : " with unknown MIME type";
          return {
            type: "error-text",
            value: [
              `Cannot read binary file${mimeTypeInfo}: \`${output.filePath}\`.`,
              "Consider using command-line tools or scripts to extract or convert the file contents if needed.",
            ].join(" "),
          };
        }

        switch (output.state) {
          case "audio":
          case "image":
          case "pdf":
          case "video": {
            const label =
              output.state === "pdf" ||
              (output.state === "image" && output.pdfPage !== undefined)
                ? "PDF"
                : MEDIA_CONFIG[output.state].label;
            const size =
              output.state === "image"
                ? output.pdfPage === undefined
                  ? `${describeImageSize(output)}${getMimeType(output.filePath) === "image/gif" ? ". A GIF is shown as its first frame, whether or not it moves" : ""}`
                  : `, page ${output.pdfPage} of ${output.pdfPageCount ?? output.pdfPage}${describeImageSize(output)}`
                : "";

            return {
              type: "content",
              value: [
                {
                  text: `${label} file: \`${output.filePath}\`${size}.`,
                  type: "text",
                },
                {
                  data: { data: output.base64Data, type: "data" },
                  mediaType: output.mimeType,
                  type: "file",
                },
              ],
            };
          }
          case "exists": {
            break;
          }
        }

        if (output.pdf) {
          return {
            type: "content",
            value: pdfReadOutput({
              content: output.content,
              filePath: output.filePath,
              read: output.pdf,
            }),
          };
        }

        if (output.office) {
          return {
            type: "text",
            value: `${output.office.summary}\n\n${output.content}`,
          };
        }

        if (output.content === "") {
          // Without this an empty file renders as a single blank numbered line,
          // which is indistinguishable from a file holding one empty line.
          return {
            type: "text",
            value:
              systemNote`File \`${output.filePath}\` exists but is empty.`.trim(),
          };
        }

        const offset = output.offset;
        const endLine = offset + output.displayedLines - 1;
        const remainingLines = output.totalLines - endLine;

        // A cut line is said on a line of its own, outside the file's text,
        // so what was left out is never copied back as if it were content.
        const cutLines = new Map(
          output.cutLines?.map(({ bytes, line }) => [line, bytes]),
        );
        const numberedContent = addLineNumbers(output.content, offset - 1)
          .split("\n")
          .map((numbered, index) => {
            const bytes = cutLines.get(offset + index);
            return bytes === undefined
              ? numbered
              : `${numbered}\n[line ${offset + index} is ${formatBytes(bytes)}; only its first ${CUT_LINE_LENGTH} characters are shown above]`;
          })
          .join("\n");

        const isPartial = offset > 1 || output.hasMoreLines;
        const header = isPartial
          ? `lines ${offset}-${endLine} (total ${output.totalLines} lines)`
          : "entire file";

        const hiddenBefore = offset - 1;

        let contentBody = "";
        if (hiddenBefore > 0) {
          contentBody += `... ${hiddenBefore} lines not shown ...\n`;
        }
        contentBody += numberedContent;
        if (output.truncatedByBytes && remainingLines > 0) {
          contentBody += `\n... ${remainingLines} lines not shown (output capped at 50KB) ...\n\n(Use ${INPUT_PARAMS.offset}=${endLine + 1} to continue)`;
        } else if (output.hasMoreLines && remainingLines > 0) {
          contentBody += `\n... ${remainingLines} lines not shown ...\n\n(Use ${INPUT_PARAMS.offset}=${endLine + 1} to continue)`;
        }

        const result = `<path>${output.filePath}</path>\n<content${isPartial ? ` lines="${header}"` : ""}>\n${contentBody}\n</content>`;
        const regionNote =
          output.regionIgnored === "not-an-image"
            ? systemNote`${INPUT_PARAMS.region} only applies to images, and \`${output.filePath}\` is not one, so it was ignored and the file read as text. Leave ${INPUT_PARAMS.region} out when reading anything but an image.`
            : "";

        return {
          type: "text",
          value:
            result +
            regionNote +
            (output.repoInstructions
              ? repoInstructionsNote(output.repoInstructions)
              : ""),
        };
      },
      name: "read_file",
      output: z.discriminatedUnion("state", [
        z.object({
          content: z.string(),
          // Each line in `content` cut to its first CUT_LINE_LENGTH
          // characters, by its number in the file, with its whole length.
          cutLines: z
            .array(z.object({ bytes: z.number(), line: z.number() }))
            .optional(),
          displayedLines: z.number(),
          filePath: z.string(),
          hasMoreLines: z.boolean(),
          modifiedAt: z.number(),
          // What a Word, PowerPoint or Excel file is and has in all, and what is
          // not in `content`. A build that knows none of this shows the text
          // alone, which says itself where something is left out.
          office: z.object({ summary: z.string() }).optional(),
          offset: z.number(),
          // A PDF's pages, whose text is `content`. A build that knows none of
          // this shows the text alone.
          pdf: PdfReadSchema.optional(),
          // Set when a region aimed at a place came with a file that is not an
          // image, which is read as usual instead.
          regionIgnored: z.literal("not-an-image").optional(),
          // The instructions of the repository the file is in, where this call
          // is the first there.
          repoInstructions: RepoInstructionsSchema.optional(),
          state: z.literal("exists"),
          totalLines: z.number(),
          truncatedByBytes: z.boolean().default(false),
        }),
        z.object({
          base64Data: z.string(),
          filePath: z.string(),
          // Absent when the image could not be measured.
          height: z.number().optional(),
          mimeType: z.string(),
          modifiedAt: z.number(),
          // Set for a part of one page of a PDF, magnified.
          pdfPage: z.number().optional(),
          pdfPageCount: z.number().optional(),
          // Set when a region was requested: the rectangle as interpreted, after
          // clamping, in the view's pixel space.
          region: RegionSchema.optional(),
          // Set when a requested rectangle could not be honored and the whole image
          // was returned instead.
          regionIgnored: z.enum(["no-place", "whole-image"]).optional(),
          renderedHeight: z.number().optional(),
          renderedWidth: z.number().optional(),
          // Set when the rectangle asked for is not the one the result shows,
          // either because clamping trimmed it or because it was not honored.
          requestedRegion: RegionSchema.optional(),
          state: z.literal("image"),
          // The size this model renders the image at, which is smaller than the
          // file whenever the file is over the provider's budget.
          viewHeight: z.number().optional(),
          viewWidth: z.number().optional(),
          width: z.number().optional(),
        }),
        z.object({
          // A whole PDF, from a build that showed a model the file itself.
          base64Data: z.string(),
          filePath: z.string(),
          mimeType: z.string(),
          modifiedAt: z.number(),
          state: z.literal("pdf"),
        }),
        z.object({
          base64Data: z.string(),
          filePath: z.string(),
          mimeType: z.string(),
          modifiedAt: z.number(),
          state: z.literal("audio"),
        }),
        z.object({
          base64Data: z.string(),
          filePath: z.string(),
          mimeType: z.string(),
          modifiedAt: z.number(),
          state: z.literal("video"),
        }),
        z.object({
          filePath: z.string(),
          state: z.literal("does-not-exist"),
          suggestions: z.array(z.string()),
        }),
        z.object({
          filePath: z.string(),
          mimeType: z.string().optional(),
          modifiedAt: z.number(),
          reason: z.enum([
            "binary-file",
            "image-too-large",
            "truncated-image",
            "undecodable-image",
            "undecodable-media",
            "undecodable-pdf",
            "unsupported-image-format",
          ]),
          state: z.literal("unsupported-format"),
        }),
        z.object({
          entries: z.array(z.string()),
          filePath: z.string(),
          state: z.literal("is-directory"),
          // How many the folder has, which a result from an earlier build lacks.
          total: z.number().optional(),
          truncated: z.boolean(),
        }),
      ]),
    },
  },
});

export const ReadFile = modelTool(readFileCapability);

/** A path as one shell word, for a command the agent is told to run. */
function shellQuoted(file: string): string {
  return `'${file.replaceAll("'", `'\\''`)}'`;
}
