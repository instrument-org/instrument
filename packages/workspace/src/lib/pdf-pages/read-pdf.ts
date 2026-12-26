import { parallel } from "radashi";
import { z } from "zod";

import { cropRegion, type RegionInput } from "../image-preview";
import { PREVIEW_LIMITS } from "../image-view-size";
import { measureImage, renderImage } from "../render-image";
import { estimatedTokensOf } from "../tool-result-clearing";
import { type PdfPages, pdfPictures, pdfText } from "./pdf-pages";
import { type PageRange, pagesIn } from "./pdfium";

/** The most pages one read shows as pictures. */
export const MAX_PAGE_PICTURES = 20;
/** The most characters of text one read of a PDF gives. */
const MAX_TEXT = 60_000;
/** The least, where a chat is all but full: the start of a page. */
const LEAST_TEXT = 1500;
/** The part of the room its text may take, so pictures get the rest. */
const TEXT_SHARE = 0.6;
/** What a read of a PDF asks room for: its most text and most pictures. */
export const PDF_READ_TOKENS = Math.ceil(
  estimatedTokensOf(MAX_TEXT, MAX_PAGE_PICTURES),
);

/** How long each half of a read may go on starting pages. */
const TEXT_MS = 6000;
const PICTURES_MS = 12_000;

/** A page's picture past this many bytes is sent as a JPEG: a scan, mostly. */
const MAX_PNG_BYTES = 512 * 1024;
/** Room for any page at the size it is drawn, so `region` keeps its pixels. */
const MAX_JPEG_BYTES = 1024 * 1024;

/** How many times larger than shown a page is drawn before it is cropped. */
const ZOOM = 3;

const PagePictureSchema = z.object({
  base64Data: z.string(),
  height: z.number(),
  mimeType: z.string(),
  width: z.number(),
});

/** What a read of a PDF keeps of it beside the text (`read_file`'s content). */
export const PdfReadSchema = z.object({
  /** The pages asked for by number, where some were. */
  asked: z.array(z.object({ first: z.number(), last: z.number() })).optional(),
  /** Set where the file lacks its end, so pages may be missing. */
  endMissing: z.boolean().optional(),
  /** Set where pages were left out that a chat with more room would show. */
  littleRoom: z.boolean().optional(),
  pageCount: z.number(),
  pages: z.array(
    z.object({
      /** How many lines of the content are this page's, its heading first. */
      lines: z.number(),
      page: z.number(),
      /** Absent too when its blob could not be read back. */
      picture: PagePictureSchema.optional(),
      /** Set where the page is shown without its text, for want of room. */
      textLeftOut: z.boolean().optional(),
    }),
  ),
  /** Set for a model that takes no pictures. */
  textOnly: z.boolean().optional(),
  /** Pages whose text or picture could not be made. */
  undrawn: z.array(z.number()).optional(),
  unread: z.array(z.number()).optional(),
});
export type PdfRead = z.output<typeof PdfReadSchema>;

/**
 * The pages `typed` names, as "3" or "3,5,8-10" or "12-", or undefined where
 * it names none.
 */
export function parsePages(typed: string): PageRange[] | undefined {
  const ranges: PageRange[] = [];
  for (const piece of typed.split(",")) {
    const [, from, dash, to] =
      /^\s*(\d+)\s*(?:([-–])\s*(\d*)\s*)?$/.exec(piece) ?? [];
    const first = Number(from);
    // JSON, which a record is, has no Infinity.
    const last = to ? Number(to) : dash ? Number.MAX_SAFE_INTEGER : first;
    if (!(first >= 1) || last < first) {
      return undefined;
    }
    ranges.push({ first, last });
  }
  return ranges;
}

/**
 * A PDF's text and a picture of each page, up to {@link MAX_PAGE_PICTURES},
 * within `room` tokens: the text first, since it says what every page is
 * about, then pictures from the first page on for as long as they fit.
 */
export async function readPdf({
  asked,
  endMissing,
  pdf,
  room,
  signal,
  textOnly,
}: {
  asked: PageRange[] | undefined;
  endMissing: boolean;
  pdf: Uint8Array;
  room: number;
  signal: AbortSignal;
  textOnly: boolean;
}): Promise<
  | { content: string; read: PdfRead; state: "read" }
  | { pageCount: number; state: "no-such-page" }
  | { state: "locked" | "unreadable" }
> {
  const ranges = asked ?? [{ first: 1, last: Number.MAX_SAFE_INTEGER }];
  const textRoom = Math.max(
    LEAST_TEXT,
    Math.min(
      MAX_TEXT,
      Math.floor((room * (textOnly ? 1 : TEXT_SHARE)) / estimatedTokensOf(1)),
    ),
  );
  const texts = await pdfText({
    pdf,
    ranges,
    signal,
    stopAt: Date.now() + TEXT_MS,
    textLimit: textRoom,
  });
  if (texts.state !== "done") {
    return texts;
  }
  const { pageCount } = texts;
  const wanted = pagesIn(ranges, pageCount);
  if (wanted.length === 0) {
    return { pageCount, state: "no-such-page" };
  }

  // Every page's own words and heading, as far as the room goes. The first is
  // cut to fit rather than left out.
  const bodies = new Map<number, string>();
  let characters = 0;
  for (const { cut, links, page, text } of texts.pages) {
    const left = textRoom - characters;
    const short = bodies.size === 0 && text.length > left;
    const body = [
      short ? text.slice(0, left) : text,
      ...(short || cut
        ? ["[The rest of this page's text is left out: it is too long.]"]
        : []),
      ...links.map(
        ({ address, text: words }) => `[link "${words}": ${address}]`,
      ),
    ]
      .filter((line) => line !== "")
      .join("\n");
    if (bodies.size > 0 && characters + body.length > textRoom) {
      break;
    }
    bodies.set(page, body);
    characters += body.length;
  }

  const pictureRoom = Math.min(
    MAX_PAGE_PICTURES,
    Math.floor(
      (room - estimatedTokensOf(characters)) / estimatedTokensOf(0, 1),
    ),
  );
  const drawn = textOnly
    ? undefined
    : await drawnPages({
        pages: wanted.slice(0, Math.max(0, pictureRoom)),
        pdf,
        signal,
      });

  const littleRoom =
    (textRoom < MAX_TEXT && bodies.size < wanted.length) ||
    (!textOnly && pictureRoom < Math.min(MAX_PAGE_PICTURES, wanted.length));

  const pages = [
    ...new Set([...bodies.keys(), ...(drawn?.pictures.keys() ?? [])]),
  ].toSorted((a, b) => a - b);
  const blocks = pages.map((page) => {
    const picture = drawn?.pictures.get(page);
    const body = bodies.get(page);
    const heading = [
      `--- Page ${page}`,
      picture ? ` (picture, ${picture.width}x${picture.height} px)` : "",
      " ---",
    ].join("");
    return {
      page,
      picture,
      textLeftOut: body === undefined,
      text: [
        heading,
        body === undefined
          ? "[Its text is left out.]"
          : body || "[No text on this page: a scan, a drawing or blank.]",
      ].join("\n"),
    };
  });
  return {
    content: blocks.map(({ text }) => text).join("\n"),
    read: {
      pageCount,
      pages: blocks.map(({ page, picture, text, textLeftOut }) => ({
        lines: text.split("\n").length,
        page,
        ...(picture && { picture }),
        ...(textLeftOut && { textLeftOut }),
      })),
      ...(asked && { asked }),
      ...(endMissing && { endMissing }),
      ...(littleRoom && { littleRoom }),
      ...(textOnly && { textOnly }),
      ...(texts.failed.length > 0 && { unread: texts.failed }),
      ...(drawn && drawn.failed.length > 0 && { undrawn: drawn.failed }),
    },
    state: "read",
  };
}

type PagePicture = z.output<typeof PagePictureSchema>;

async function drawnPages({
  pages,
  pdf,
  signal,
}: {
  pages: number[];
  pdf: Uint8Array;
  signal: AbortSignal;
}): Promise<{ failed: number[]; pictures: Map<number, PagePicture> }> {
  if (pages.length === 0) {
    return { failed: [], pictures: new Map() };
  }
  let answer: PdfPages<"drawn">;
  try {
    answer = await pdfPictures({
      pdf,
      ranges: pages.map((page) => ({ first: page, last: page })),
      signal,
      stopAt: Date.now() + PICTURES_MS,
    });
  } catch {
    signal.throwIfAborted();
    // Its text is still worth having.
    return { failed: pages, pictures: new Map() };
  }
  if (answer.state !== "done") {
    return { failed: pages, pictures: new Map() };
  }
  const pictures = await parallel(
    4,
    answer.pages,
    async ({ page, png }) => [page, await sendable(png, signal)] as const,
  );
  const made = new Map(pictures);
  return { failed: pages.filter((page) => !made.has(page)), pictures: made };
}

/** A page's picture, as a JPEG where it is large, measured as it is sent. */
async function sendable(
  png: Uint8Array,
  signal: AbortSignal,
): Promise<PagePicture> {
  const bytes = Buffer.from(png);
  const size = measureImage(bytes);
  const { height = 0, width = 0 } = size ?? {};
  if (bytes.byteLength > MAX_PNG_BYTES && size !== undefined) {
    const jpeg = await renderImage({
      bytes,
      format: "jpeg",
      maxBytes: MAX_JPEG_BYTES,
      signal,
      target: size,
    });
    if (jpeg.state === "rendered") {
      return {
        base64Data: jpeg.image.bytes.toString("base64"),
        height: jpeg.image.height,
        mimeType: jpeg.image.mediaType,
        width: jpeg.image.width,
      };
    }
  }
  return {
    base64Data: bytes.toString("base64"),
    height,
    mimeType: "image/png",
    width,
  };
}

/**
 * A rectangle of one page, drawn large from the PDF and magnified. Undefined
 * where the rectangle names no part of the page or the page cannot be drawn.
 */
export async function zoomPdfPage({
  page,
  pdf,
  region,
  signal,
}: {
  page: number;
  pdf: Uint8Array;
  region: RegionInput;
  signal: AbortSignal;
}) {
  const answer = await pdfPictures({
    pdf,
    ranges: [{ first: page, last: page }],
    scale: ZOOM,
    signal,
  });
  const drawn = answer.state === "done" ? answer.pages[0] : undefined;
  if (answer.state !== "done" || drawn === undefined) {
    return undefined;
  }
  const { height, png, width } = drawn;
  const cropped = await cropRegion({
    fileData: Buffer.from(png),
    limits: PREVIEW_LIMITS,
    region,
    signal,
    size: { height: height * ZOOM, width: width * ZOOM },
    view: { height, width },
  });
  return cropped.map((crop) =>
    crop.state === "cropped"
      ? { ...crop, page, pageCount: answer.pageCount, view: { height, width } }
      : undefined,
  );
}

/** Page numbers as runs: 1, 8-9, 12. */
function runs(pages: number[]): string {
  const out: [number, number][] = [];
  for (const page of pages) {
    const last = out.at(-1);
    if (last && last[1] === page - 1) {
      last[1] = page;
    } else {
      out.push([page, page]);
    }
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(", ");
}

const pagesNamed = (pages: number[]) =>
  `${pages.length === 1 ? "page" : "pages"} ${runs(pages)}`;

/** What a model is given for a PDF: what it has of it, then page by page. */
export function pdfReadOutput({
  content,
  filePath,
  read,
}: {
  content: string;
  filePath: string;
  read: PdfRead;
}) {
  const lines = content.split("\n");
  let at = 0;
  const blocks = read.pages.map(({ lines: count, page, picture }) => {
    const text = lines.slice(at, at + count).join("\n");
    at += count;
    return { page, picture, text };
  });
  return [
    { text: headOf({ filePath, read }), type: "text" as const },
    ...blocks.flatMap(({ picture, text }) => [
      { text, type: "text" as const },
      ...(picture
        ? [
            {
              data: { data: picture.base64Data, type: "data" as const },
              mediaType: picture.mimeType,
              type: "file" as const,
            },
          ]
        : []),
    ]),
  ];
}

function headOf({ filePath, read }: { filePath: string; read: PdfRead }) {
  const { asked, pageCount, textOnly } = read;
  const undrawn = read.undrawn ?? [];
  const unread = read.unread ?? [];
  const wanted = pagesIn(asked ?? [{ first: 1, last: pageCount }], pageCount);
  const shown = new Set(read.pages.map(({ page }) => page));
  const pictured = new Set(
    read.pages.flatMap(({ page, picture }) => (picture ? [page] : [])),
  );
  const unpictured = textOnly
    ? []
    : wanted.filter((page) => !pictured.has(page) && !undrawn.includes(page));
  const textAlone = unpictured.filter((page) => shown.has(page));
  const absent = wanted.filter((page) => !shown.has(page));
  const quoted = `'${filePath.replaceAll("'", `'\\''`)}'`;
  const which =
    wanted.length < pageCount
      ? `${pagesNamed(wanted)} of ${pageCount}`
      : pageCount === 1
        ? "its one page"
        : `all ${pageCount} pages`;
  const textless = read.pages.flatMap(({ page, textLeftOut }) =>
    textLeftOut ? [page] : [],
  );
  const complete =
    textless.length +
      unpictured.length +
      undrawn.length +
      absent.length +
      unread.length ===
    0;
  const each = wanted.length === 1 ? "" : "each ";
  return [
    complete
      ? `PDF file: \`${filePath}\`, ${which}, ${textOnly ? "as text" : `${each}as text and a picture`}.`
      : `PDF file: \`${filePath}\`, ${which}. Below: the text of ${pagesNamed([...shown].filter((page) => !unread.includes(page) && !textless.includes(page)))}${pictured.size > 0 ? ` and ${pictured.size === 1 ? "a picture" : "pictures"} of ${pagesNamed([...pictured])}` : ""}.`,
    ...(textOnly
      ? [
          `Read for a model that takes no pictures: what only shows (a chart, a photo, a crossed-out line, a highlight, a color) is not here, and nothing marks where it was. \`darkline export ${quoted} --to md --ocr auto\` keeps tables and reads scanned pages.`,
        ]
      : []),
    ...(textAlone.length > 0
      ? [
          `Of ${pagesNamed(textAlone)} you have the text alone: a chart, a scan, a crossed-out line, a highlight or a color there is not in it, and nothing marks where one was.`,
        ]
      : []),
    ...(textless.length > 0
      ? [
          `Of ${pagesNamed(textless)} you have the picture alone: for the text too, read ${textless.length === 1 ? "it" : "them"} again with \`pages\`.`,
        ]
      : []),
    ...(absent.length > 0
      ? [
          `Nothing of ${pagesNamed(absent)} is here, so do not take ${absent.length === 1 ? "it" : "them"} as read.`,
        ]
      : []),
    ...(read.littleRoom &&
    (textless.length > 0 || unpictured.length > 0 || absent.length > 0)
      ? ["Less is shown than usual, to fit the room left in this chat."]
      : []),
    ...(undrawn.length > 0
      ? [
          `No picture could be made of ${pagesNamed(undrawn)} here: try \`darkline render ${quoted} -p ${undrawn[0] ?? 1} -o page.png\` and read that.`,
        ]
      : []),
    ...(unread.length > 0
      ? [
          `The text of ${pagesNamed(unread)} could not be read: go by the picture, or try \`darkline text ${quoted} -p ${unread[0] ?? 1} --ocr auto\`.`,
        ]
      : []),
    ...(read.endMissing
      ? [
          "The file is cut short or damaged, so it may have had more pages than were found.",
        ]
      : []),
    ...(unpictured.length > 0 || absent.length > 0
      ? [
          `To see pages, pass \`pages\`, as "21-40" or "3,5,8-10", at most ${MAX_PAGE_PICTURES} pictures at a time; to find the page something is on, use \`darkline find\`.`,
        ]
      : []),
    ...(pictured.size > 0
      ? [
          "To magnify part of a page, pass its number as `pages` and a `region` in the pixels of its picture.",
        ]
      : []),
  ].join(" ");
}
