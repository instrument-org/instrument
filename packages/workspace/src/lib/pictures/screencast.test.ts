import { afterEach, describe, expect, it, vi } from "vitest";

import { BrowserTargetIdSchema } from "../../types";
import { type Bitmap } from "./png";
import { startScreencast } from "./screencast";

const encodes = vi.hoisted(
  () =>
    [] as {
      asked: unknown[];
      bitmap: unknown;
      done: () => void;
    }[],
);

vi.mock("./answer-capture", () => ({
  base64Of: (bytes: Uint8Array) => String(bytes[0]),
  encodeCapture: (bitmap: { data: Uint8Array }, ...asked: unknown[]) =>
    new Promise<Uint8Array>((resolve) => {
      encodes.push({ asked, bitmap, done: () => resolve(bitmap.data) });
    }),
}));

const targetId = BrowserTargetIdSchema.parse("tab_00000000018888888888888888");

describe("startScreencast", () => {
  afterEach(() => {
    vi.useRealTimers();
    encodes.length = 0;
  });

  it("takes the next frame while one is encoded, at most two waiting, and sends them in the order taken", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let taken = 0;
    const screencastFrame = vi.fn(
      (): Promise<Bitmap> =>
        Promise.resolve({
          data: new Uint8Array([++taken]),
          height: 1,
          width: 1,
        }),
    );
    const sent: string[] = [];
    const stop = startScreencast({
      capture: { screencastFrame },
      failed: vi.fn(),
      judged: () => ({}),
      params: { format: "png" },
      send: (frame) => sent.push(frame.data),
      targetId,
      withheld: () => false,
    });
    await vi.advanceTimersByTimeAsync(500);
    const takenWhileFirstEncodes = screencastFrame.mock.calls.length;
    encodes[0]?.done();
    await vi.advanceTimersByTimeAsync(0);
    encodes[1]?.done();
    await vi.advanceTimersByTimeAsync(100);
    stop();

    expect({
      sent,
      taken: screencastFrame.mock.calls.length,
      takenWhileFirstEncodes,
    }).toEqual({
      sent: ["1", "2"],
      taken: 3,
      takenWhileFirstEncodes: 2,
    });
  });

  it("encodes each frame as a fast PNG where the agent asks for PNG", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const stop = startScreencast({
      capture: {
        screencastFrame: () =>
          Promise.resolve({ data: new Uint8Array([1]), height: 1, width: 1 }),
      },
      failed: vi.fn(),
      judged: () => ({}),
      params: { format: "png" },
      send: vi.fn(),
      targetId,
      withheld: () => false,
    });
    await vi.advanceTimersByTimeAsync(0);
    stop();

    expect(encodes[0]?.asked).toEqual(["png", 80, { fast: true }]);
  });
});
