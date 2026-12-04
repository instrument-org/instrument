import { type FrameRead } from "@/shared/page-words";
import { type WebContents, type WebFrameMain } from "electron";

/** How long a frame below the main one has to answer a read before the read goes on without it. */
const FRAME_READ_MS = 2_000;

/**
 * The smallest frame read, in CSS pixels of its own viewport: anything less
 * is a tracker's pixel or an empty slot, with nothing a person reads.
 */
const SMALLEST_FRAME_AREA = 100 * 100;

/**
 * Runs `script` (an expression) in the page's own frame and in every frame
 * below it big enough to show something, frames from other sites included,
 * and returns what each returned, the page's own first. The page's own read
 * failing fails the whole read; a frame below it that fails, or that takes
 * longer than `FRAME_READ_MS` (a frame whose script never yields), is left
 * out, as is one too small to read.
 */
export async function readEveryFrame(
  contents: WebContents,
  script: string,
): Promise<FrameRead[]> {
  const main = contents.mainFrame;
  const focusedId = contents.focusedFrame?.frameTreeNodeId;
  const below = main.framesInSubtree.filter(
    (frame) =>
      frame.frameTreeNodeId !== main.frameTreeNodeId && !frame.detached,
  );
  const [raw, ...frames] = await Promise.all([
    main.executeJavaScript(script),
    ...below.map((frame) => readFrame(frame, script)),
  ]);
  return [
    {
      focused: focusedId === undefined || focusedId === main.frameTreeNodeId,
      main: true,
      origin: main.origin,
      raw,
    },
    ...below.flatMap((frame, index) => {
      const read = frames[index];
      return read === null || read === undefined
        ? []
        : [
            {
              focused: frame.frameTreeNodeId === focusedId,
              main: false,
              origin: frame.origin,
              raw: read,
            },
          ];
    }),
  ];
}

/** What `script` returned in a frame below the main one, or null for one left out. */
async function readFrame(
  frame: WebFrameMain,
  script: string,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      frame.executeJavaScript(
        `innerWidth * innerHeight < ${SMALLEST_FRAME_AREA} ? null : ${script}`,
      ),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          resolve(null);
        }, FRAME_READ_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
