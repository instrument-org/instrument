import type { Protocol } from "devtools-protocol";

import { execa } from "execa";
import { describe, expect, it, vi } from "vitest";

import { displayP3Profile } from "../../test/helpers/display-p3-profile";
import { withIccProfile } from "../../test/helpers/rgb-png";
import { FFMPEG_PATH } from "../ffmpeg";
import { type BrowserConfig, type BrowserTargetId } from "../../types";
import { answerCapture, encodeCapture } from "./answer-capture";
import { type Bitmap, decodePng, encodePng } from "./png";

const TARGET = "target-1" as BrowserTargetId;

/** A bitmap whose every row is one opaque gray, the next one down a step lighter, from `first`. */
function rowsFrom(width: number, height: number, first: number): Bitmap {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([first + y, first + y, first + y, 255], (y * width + x) * 4);
    }
  }
  return { data, height, width };
}

/** The first byte of each row's first pixel. */
function rowValues({ data, height, width }: Bitmap) {
  return Array.from({ length: height }, (_row, y) => data[y * width * 4]);
}

function captureOf(frame: Bitmap = rowsFrom(2, 2, 1)) {
  return {
    frame: vi.fn(() => Promise.resolve(frame)),
    hold: vi.fn(() => Promise.resolve({ pageZoom: 1 })),
    printToPDF: vi.fn(() => Promise.resolve(new Uint8Array([37, 80, 68, 70]))),
    release: vi.fn(),
    screencastFrame: vi.fn(() => Promise.resolve(frame)),
  } satisfies NonNullable<BrowserConfig["capture"]>;
}

const asked = (
  capture: ReturnType<typeof captureOf>,
  method: string,
  params: unknown,
  send: (method: string, params: unknown) => Promise<unknown> = () =>
    Promise.reject(new Error("nothing sent")),
  frameSession?: string,
) =>
  answerCapture({
    capture,
    frameSession,
    judged: { url: "https://a.example/" },
    method,
    params,
    send,
    targetId: TARGET,
  });

describe("answerCapture", () => {
  it("encodes the viewport main reads as the PNG asked for, judged against the page's document", async () => {
    const capture = captureOf(rowsFrom(3, 2, 40));

    const { data } = (await asked(capture, "Page.captureScreenshot", {
      format: "png",
    })) as Protocol.Page.CaptureScreenshotResponse;

    const image = decodePng(Buffer.from(data, "base64"));
    expect({
      judged: capture.frame.mock.calls[0],
      rows: rowValues(image),
      size: [image.width, image.height],
    }).toEqual({
      judged: [TARGET, { url: "https://a.example/" }],
      rows: [40, 41],
      size: [3, 2],
    });
  });

  it("encodes the viewport as a JPEG when asked for one", async () => {
    const { data } = (await asked(captureOf(), "Page.captureScreenshot", {
      format: "jpeg",
      quality: 50,
    })) as Protocol.Page.CaptureScreenshotResponse;

    expect([...Buffer.from(data, "base64").subarray(0, 3)]).toEqual([
      0xff, 0xd8, 0xff,
    ]);
  });

  it("answers a print with the bytes main printed", async () => {
    const capture = captureOf();

    await expect(
      asked(capture, "Page.printToPDF", { landscape: true }),
    ).resolves.toEqual({ data: Buffer.from("%PDF").toString("base64") });
    expect(capture.printToPDF.mock.calls[0]).toEqual([
      TARGET,
      { landscape: true },
      { url: "https://a.example/" },
    ]);
  });

  it("takes a clip in view out of the visible viewport at the page's zoom, without reaching beyond it", async () => {
    const capture = captureOf();
    capture.hold.mockResolvedValue({ pageZoom: 0.5 });
    // A guest that draws a tenth of a pixel to a unit, each row of the
    // capture its own gray.
    const send = vi.fn((method: string) =>
      Promise.resolve(
        method === "Page.getLayoutMetrics"
          ? {
              cssVisualViewport: {
                clientHeight: 1600,
                clientWidth: 2560,
                pageX: 200,
                pageY: 400,
              },
            }
          : { data: encodePng(rowsFrom(128, 80, 0)).toString("base64") },
      ),
    );

    const { data } = (await asked(
      capture,
      "Page.captureScreenshot",
      { clip: { height: 100, scale: 1, width: 200, x: 300, y: 500 } },
      send,
    )) as Protocol.Page.CaptureScreenshotResponse;

    const image = decodePng(Buffer.from(data, "base64"));
    expect({
      sent: send.mock.calls.find(([sent]) => sent === "Page.captureScreenshot"),
      size: [image.width, image.height],
      rows: rowValues(image),
    }).toEqual({
      sent: [
        "Page.captureScreenshot",
        {
          captureBeyondViewport: false,
          clip: { height: 800, scale: 1, width: 1280, x: 100, y: 200 },
          format: "png",
        },
      ],
      size: [10, 5],
      rows: [5, 6, 7, 8, 9],
    });
  });

  it("refuses a capture or print sent to a frame", async () => {
    await expect(
      asked(captureOf(), "Page.printToPDF", {}, undefined, "frame-session"),
    ).rejects.toThrow("works on the whole tab");
  });

  it("joins a page taller than the viewport from pieces taken while main holds it, and lets go after", async () => {
    const capture = captureOf();
    const send = vi.fn((method: string, params: unknown) => {
      if (method === "Page.getLayoutMetrics") {
        return Promise.resolve({
          cssContentSize: { height: 5, width: 2, x: 0, y: 0 },
          cssVisualViewport: { clientHeight: 2, clientWidth: 2 },
        });
      }
      const { clip } = params as Protocol.Page.CaptureScreenshotRequest;
      return Promise.resolve({
        data: encodePng(
          rowsFrom(clip?.width ?? 0, clip?.height ?? 0, clip?.y ?? 0),
        ).toString("base64"),
      });
    });

    const { data } = (await asked(
      capture,
      "Page.captureScreenshot",
      { captureBeyondViewport: true, format: "png" },
      send,
    )) as Protocol.Page.CaptureScreenshotResponse;

    expect({
      held: capture.hold.mock.calls.length,
      released: capture.release.mock.calls.length,
      rows: rowValues(decodePng(Buffer.from(data, "base64"))),
    }).toEqual({ held: 1, released: 1, rows: [0, 1, 2, 3, 4] });
  });

  it("keeps the pieces' color profile in a JPEG of a page taller than the viewport", async () => {
    // Larger than one JPEG segment has room for, so it is split in two.
    const profile = Buffer.alloc(70_000, 7);
    profile.write("a display's ICC profile");
    const send = vi.fn((method: string, params: unknown) => {
      if (method === "Page.getLayoutMetrics") {
        return Promise.resolve({
          cssContentSize: { height: 5, width: 2, x: 0, y: 0 },
          cssVisualViewport: { clientHeight: 2, clientWidth: 2 },
        });
      }
      const { clip } = params as Protocol.Page.CaptureScreenshotRequest;
      return Promise.resolve({
        data: withIccProfile(
          encodePng(
            rowsFrom(clip?.width ?? 0, clip?.height ?? 0, clip?.y ?? 0),
          ),
          profile,
        ).toString("base64"),
      });
    });

    const { data } = (await asked(
      captureOf(),
      "Page.captureScreenshot",
      { captureBeyondViewport: true, format: "jpeg" },
      send,
    )) as Protocol.Page.CaptureScreenshotResponse;

    // Each segment up to the image's data: its marker, and an ICC
    // profile's part where it is one.
    const jpeg = Buffer.from(data, "base64");
    const markers: string[] = [];
    const parts: Buffer[] = [];
    for (let at = 2; jpeg[at] === 0xff && jpeg[at + 1] !== 0xda;) {
      const length = jpeg.readUInt16BE(at + 2);
      markers.push((jpeg[at + 1] ?? 0).toString(16));
      if (jpeg.toString("latin1", at + 4, at + 16) === "ICC_PROFILE\0") {
        parts.push(jpeg.subarray(at + 18, at + 2 + length));
      }
      at += 2 + length;
    }
    expect({
      first: markers.slice(0, 3),
      profile: Buffer.concat(parts).equals(profile),
    }).toEqual({ first: ["e2", "e2", "fe"], profile: true });
  });

  it("converts a page taller than the viewport from Display P3 to an sRGB JPEG", async () => {
    // Every pixel P3's teal, as the guest captures a page's rgb(0, 128, 128).
    const send = vi.fn((method: string, params: unknown) => {
      if (method === "Page.getLayoutMetrics") {
        return Promise.resolve({
          cssContentSize: { height: 40, width: 16, x: 0, y: 0 },
          cssVisualViewport: {
            clientHeight: 16,
            clientWidth: 16,
            pageX: 0,
            pageY: 0,
          },
        });
      }
      const { clip } = params as Protocol.Page.CaptureScreenshotRequest;
      const width = clip?.width ?? 0;
      const height = clip?.height ?? 0;
      return Promise.resolve({
        data: withIccProfile(
          encodePng({
            data: Uint8Array.from(
              Array.from({ length: width * height }, () => [
                127, 126, 55, 255,
              ]).flat(),
            ),
            height,
            width,
          }),
          displayP3Profile(),
        ).toString("base64"),
      });
    });

    const { data } = (await asked(
      captureOf(),
      "Page.captureScreenshot",
      { captureBeyondViewport: true, format: "jpeg", quality: 100 },
      send,
    )) as Protocol.Page.CaptureScreenshotResponse;

    const jpeg = Buffer.from(data, "base64");
    const { stdout } = await execa(
      FFMPEG_PATH,
      [
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ],
      { encoding: "buffer", input: jpeg },
    );
    expect({
      middle: [
        ...stdout.subarray(20 * 16 * 3 + 8 * 3, 20 * 16 * 3 + 9 * 3),
      ].map((value) => Math.round(value / 4) * 4),
      profile: jpeg.includes("ICC_PROFILE\0", 0, "latin1"),
    }).toEqual({ middle: [0, 128, 128], profile: false });
  });

  it("takes the pieces where the page's zoom draws them", async () => {
    const capture = captureOf();
    capture.hold.mockResolvedValue({ pageZoom: 0.5 });
    const send = vi.fn((method: string) =>
      Promise.resolve(
        method === "Page.getLayoutMetrics"
          ? {
              cssVisualViewport: {
                clientHeight: 1600,
                clientWidth: 2560,
                pageX: 0,
                pageY: 0,
              },
            }
          : { data: encodePng(rowsFrom(250, 150, 0)).toString("base64") },
      ),
    );

    await asked(
      capture,
      "Page.captureScreenshot",
      {
        captureBeyondViewport: true,
        clip: { height: 300, scale: 1, width: 500, x: 100, y: 1900 },
      },
      send,
    );

    expect(
      send.mock.calls.find(([sent]) => sent === "Page.captureScreenshot"),
    ).toEqual([
      "Page.captureScreenshot",
      {
        captureBeyondViewport: true,
        clip: { height: 800, scale: 1, width: 1280, x: 50, y: 950 },
        format: "png",
      },
    ]);
  });

  it("refuses a page that reports no size, holding nothing", async () => {
    const capture = captureOf();

    await expect(
      asked(
        capture,
        "Page.captureScreenshot",
        { captureBeyondViewport: true },
        () => Promise.resolve({}),
      ),
    ).rejects.toThrow("The page did not report its size");
    expect(capture.hold).not.toHaveBeenCalled();
  });

  it("holds the page at its width while the pieces are taken, and lets go of that after a piece fails", async () => {
    const send = vi.fn((method: string, _params?: unknown) =>
      method === "Page.getLayoutMetrics"
        ? Promise.resolve({
            cssContentSize: { height: 5, width: 2, x: 0, y: 0 },
            cssVisualViewport: { clientHeight: 2, clientWidth: 2 },
          })
        : method === "Page.captureScreenshot"
          ? Promise.reject(new Error("not drawn"))
          : Promise.resolve({ result: { objectId: "sheet-1" } }),
    );

    await expect(
      asked(
        captureOf(),
        "Page.captureScreenshot",
        { captureBeyondViewport: true },
        send,
      ),
    ).rejects.toThrow("not drawn");
    expect(
      send.mock.calls.map(([method, params]) => [
        method,
        (params as { objectId?: string }).objectId,
      ]),
    ).toEqual([
      ["Page.getLayoutMetrics", undefined],
      ["Runtime.evaluate", undefined],
      ["Page.captureScreenshot", undefined],
      ["Runtime.callFunctionOn", "sheet-1"],
      ["Runtime.releaseObject", "sheet-1"],
    ]);
  });

  it("lets go of the page when a piece fails", async () => {
    const capture = captureOf();
    const send = vi.fn((method: string) =>
      method === "Page.getLayoutMetrics"
        ? Promise.resolve({
            cssContentSize: { height: 5, width: 2, x: 0, y: 0 },
            cssVisualViewport: { clientHeight: 2, clientWidth: 2 },
          })
        : Promise.reject(new Error("not drawn")),
    );

    await expect(
      asked(
        capture,
        "Page.captureScreenshot",
        { captureBeyondViewport: true },
        send,
      ),
    ).rejects.toThrow("not drawn");
    expect(capture.release.mock.calls).toEqual([[TARGET]]);
  });
});

describe("encodeCapture", () => {
  it("encodes a fast PNG where asked, as a screencast frame is, which reads back as it was", async () => {
    // Rows of a flat page with a run of text-like marks, and a row of noise.
    const width = 64;
    const data = Uint8Array.from(
      Array.from({ length: width * 6 }, (_pixel, at) =>
        at >= width * 5
          ? [(at * 97) % 256, (at * 31) % 256, (at * 7) % 256, 255]
          : at % 9 < 2
            ? [30, 30, 30, 255]
            : [255, 255, 255, 255],
      ).flat(),
    );
    const bitmap = { data, height: 6, width };

    const png = await encodeCapture(
      { ...bitmap, data: data.slice() },
      "png",
      undefined,
      { fast: true },
    );

    expect(Buffer.from(png)).toEqual(encodePng(bitmap, { fast: true }));
    expect(Buffer.from(png)).not.toEqual(encodePng(bitmap));
    expect([...decodePng(png).data]).toEqual([...data]);
  });
});
