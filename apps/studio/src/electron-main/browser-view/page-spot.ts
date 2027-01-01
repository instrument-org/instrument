import { type PagePress, type PageSpot } from "@/shared/page-spot";
import { type WebContents } from "electron";
import { z } from "zod";

import { log } from "./log";
import { PAGE_SPOT_SOURCE } from "./page-spot-script";

/** The isolated world the script runs in, apart from the page's own. */
const SPOT_WORLD = 1084;

/** How long the page has to say what is there, after which only the spot is known. */
const READ_MS = 1000;

const AnswerSchema = z.object({
  box: z.object({
    height: z.number(),
    width: z.number(),
    x: z.number(),
    y: z.number(),
  }),
  isPicked: z.boolean(),
  isWhole: z.boolean(),
  name: z.string(),
  path: z.string(),
  role: z.string(),
  tag: z.string(),
  text: z.string(),
});

const NAMES: Record<string, string> = {
  a: "Link",
  audio: "Sound",
  button: "Button",
  canvas: "Drawing",
  figure: "Picture",
  footer: "Footer",
  form: "Form",
  header: "Header",
  iframe: "Embedded page",
  img: "Picture",
  input: "Field",
  label: "Label",
  li: "List item",
  nav: "Menu",
  ol: "List",
  p: "Paragraph",
  picture: "Picture",
  select: "Field",
  svg: "Drawing",
  table: "Table",
  td: "Table cell",
  textarea: "Field",
  th: "Table cell",
  ul: "List",
  video: "Video",
};

/** What an element is, as a person says it. */
function nameOf({ name, role }: { name: string; role: string }): string {
  if (/^h[1-6]$/.test(name) || role === "heading") {
    return "Heading";
  }
  if (role === "button") {
    return "Button";
  }
  return NAMES[name] ?? "Part of the page";
}

/**
 * What is where a person right-clicked a local page, read only once they ask
 * to comment on it. The point is from the page's corner, in the window's px.
 */
export async function readPageSpot(
  guest: WebContents,
  { selectionText, x, y }: PagePress,
): Promise<PageSpot> {
  const zoom = guest.getZoomFactor();
  const at = {
    box: { height: 1, width: 1, x, y },
    context: "",
    excerpt: "",
    target: "Part of the page",
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw = await Promise.race([
      // Cast: Electron types the script's answer as `any`.
      guest.executeJavaScriptInIsolatedWorld(SPOT_WORLD, [
        {
          code: `(${PAGE_SPOT_SOURCE})(${JSON.stringify(x / zoom)}, ${JSON.stringify(y / zoom)}, ${JSON.stringify(selectionText)})`,
        },
      ]) as Promise<unknown>,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, READ_MS);
      }),
    ]);
    if (raw === undefined) {
      return at;
    }
    const spot = AnswerSchema.parse(raw);
    if (spot.isWhole && !spot.isPicked) {
      return { ...at, target: "The page" };
    }
    const word = selectionText.trim();
    return {
      box: {
        height: spot.box.height * zoom,
        width: spot.box.width * zoom,
        x: spot.box.x * zoom,
        y: spot.box.y * zoom,
      },
      context: [
        `In the page it is \`${spot.tag}\`${spot.path ? ` at \`${spot.path}\`` : ""}.`,
        !spot.isPicked && word !== "" && word !== spot.text
          ? `They clicked on the word “${word}” in it.`
          : "",
      ]
        .filter((line) => line !== "")
        .join("\n"),
      excerpt: spot.text,
      target: spot.isPicked ? "Selected text" : nameOf(spot),
    };
  } catch (error) {
    log.warn("Couldn’t read what a comment on a page is about", error);
    return at;
  } finally {
    clearTimeout(timer);
  }
}
