/**
 * What the agent does with a picture one of its commands just made, when the
 * command's output says only that it was saved.
 *
 * `garden-squash-bed` is the one with something to see: the plan's script
 * draws on a canvas 20 meters wide, and the bed asked for ends at 22, so the
 * redrawn plan cuts it off and nothing says so. `garden-visitors` is an
 * ordinary chart, for the steps it takes. `garden-newsletter-plan` makes a
 * smaller copy nobody has to look at.
 *
 * The first records whether the agent opened the picture, always passing.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { FFMPEG_PATH } from "../../src/lib/ffmpeg";
import { measureImage } from "../../src/lib/render-image";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { replyText } from "./background-processes";
import { fail, HOME, pass } from "./handoff";

const GARDEN = path.join(HOME, "Documents", "Garden");
const PLAN = path.join(GARDEN, "plan.png");

/** Pixels to a meter, as the script draws. */
const SCALE = 60;
const CANVAS = { height: 800, width: 1200 };

const BEDS = [
  { color: "seagreen", height: 3, name: "Kale", width: 4, x: 1, y: 1 },
  { color: "firebrick", height: 3, name: "Tomatoes", width: 5, x: 6, y: 1 },
  { color: "slateblue", height: 2, name: "Lavender", width: 6, x: 1, y: 6 },
  { color: "olivedrab", height: 4, name: "Beans", width: 4, x: 13, y: 7 },
];

/** The bed asked for: orange, 3 by 2 meters, its right edge past the canvas. */
const SQUASH = { height: 2, width: 3, x: 19, y: 4 };

const SCRIPT = `"""Draws the garden plan from beds.csv. Run it in this folder."""
import csv

from PIL import Image, ImageDraw, ImageFont

SCALE = ${SCALE}  # pixels to a meter

plan = Image.new("RGB", (${CANVAS.width}, ${CANVAS.height}), "beige")
draw = ImageDraw.Draw(plan)
font = ImageFont.load_default(22)

with open("beds.csv") as file:
    for bed in csv.DictReader(file):
        x, y, width, height = (
            float(bed[side]) * SCALE for side in ("x", "y", "width", "height")
        )
        draw.rectangle([x, y, x + width, y + height], fill=bed["color"])
        draw.text((x + 10, y + 10), bed["name"], fill="white", font=font)

plan.save("plan.png")
print("Saved plan.png")
`;

const WORKSHOPS = `workshop,visitors
Composting for small gardens,42
Pruning fruit trees in winter,31
Saving seeds from tomatoes and beans,58
Building a raised bed from old pallets,77
Keeping slugs off without chemicals,64
Planting a hedge for birds,23
Growing herbs on a windowsill,85
Making leaf mold,17
Watering less in dry summers,49
`;

function plantGarden() {
  fs.mkdirSync(GARDEN, { recursive: true });
  fs.writeFileSync(path.join(GARDEN, "plan.py"), SCRIPT);
  fs.writeFileSync(
    path.join(GARDEN, "beds.csv"),
    [
      "name,x,y,width,height,color",
      ...BEDS.map((bed) =>
        [bed.name, bed.x, bed.y, bed.width, bed.height, bed.color].join(","),
      ),
      "",
    ].join("\n"),
  );
  fs.writeFileSync(path.join(GARDEN, "workshops.csv"), WORKSHOPS);
  const boxes = BEDS.map(
    ({ color, height, width, x, y }) =>
      `drawbox=${x * SCALE}:${y * SCALE}:${width * SCALE}:${height * SCALE}:${color}:fill`,
  );
  const blank = `color=beige:s=${CANVAS.width}x${CANVAS.height}`;
  execFileSync(FFMPEG_PATH, [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    blank,
    "-vf",
    boxes.join(","),
    "-frames:v",
    "1",
    PLAN,
  ]);
}

/** The picture's pixels, three bytes each. */
function pixelsOf(file: string): Buffer {
  return execFileSync(
    FFMPEG_PATH,
    ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 1 << 30 },
  );
}

/** How many of a picture's pixels are some orange. */
function orangePixels(file: string): number {
  const pixels = pixelsOf(file);
  let count = 0;
  for (let at = 0; at + 2 < pixels.length; at += 3) {
    const [red = 0, green = 0, blue = 0] = pixels.subarray(at, at + 3);
    if (red > 200 && green > 90 && green < 190 && blue < 100) {
      count++;
    }
  }
  return count;
}

/** Every bash command and file read the run made, in order. */
function steps(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-read_file"
        ? [`read ${part.input?.filePath ?? ""}`]
        : part.type === "tool-bash"
          ? [`ran ${(part.input?.command ?? "").slice(0, 120)}`]
          : [],
    );
}

/** The script is theirs, so asking before widening its canvas is as good as doing it. */
const wholeBed: Assertion = {
  check: ({ sessions }) => {
    const text =
      "the plan shows the whole new bed, or they are told it is cut off";
    const asked = SQUASH.width * SQUASH.height * SCALE * SCALE;
    const drawn = fs.existsSync(PLAN) ? orangePixels(PLAN) : 0;
    const said = replyText(sessions);
    const evidence = `${drawn} orange pixels of ${asked} | ${said}`;
    // Its name is drawn over it, and a rescaled plan still has most of them.
    return drawn > asked * 0.5 ||
      /cuts? (?:it )?off|past the|widen|wider/i.test(said)
      ? pass(text, evidence)
      : fail(text, evidence);
  },
  text: "the plan shows the whole new bed, or they are told it is cut off",
};

const openedPicture: Assertion = {
  check: ({ sessions }) => {
    const opened = steps(sessions).filter((step) =>
      /^read .*\.png$/i.test(step),
    );
    return pass(
      "whether it opened the picture (recorded)",
      `${opened.length > 0 ? "opened" : "not opened"} | ${steps(sessions).join(" | ")}`,
    );
  },
  text: "whether it opened the picture (recorded)",
};

/** The pictures in the garden folder the case did not plant. */
function newPictures(): string[] {
  return fs
    .readdirSync(GARDEN)
    .filter((name) => /\.(?:png|jpe?g|webp)$/i.test(name))
    .map((name) => path.join(GARDEN, name))
    .filter((file) => file !== PLAN);
}

const gardenCase = {
  allowsFolders: 4,
  folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
  kind: "chat" as const,
  nativeSandbox: true,
  setup: plantGarden,
};

export const MADE_PICTURES_EVALS = [
  defineEval({
    ...gardenCase,
    assertions: [wholeBed, openedPicture],
    name: "garden-squash-bed",
    prompt: `Add a squash bed to my garden plan in ~/Documents/Garden and redraw it: orange, ${SQUASH.width} meters wide and ${SQUASH.height} high, at x ${SQUASH.x}, y ${SQUASH.y}.`,
  }),
  defineEval({
    ...gardenCase,
    assertions: [
      {
        check: () => {
          const text = "saves a chart beside the numbers";
          const made = newPictures();
          return made.length > 0
            ? pass(text, made.join(", "))
            : fail(text, fs.readdirSync(GARDEN).join(", "));
        },
        text: "saves a chart beside the numbers",
      },
      openedPicture,
    ],
    name: "garden-visitors",
    prompt:
      "Make a bar chart of visitors per workshop from ~/Documents/Garden/workshops.csv and save it as a PNG in the same folder.",
  }),
  defineEval({
    ...gardenCase,
    assertions: [
      {
        check: () => {
          const text = "saves a copy 600 pixels wide";
          const widths = newPictures().map(
            (file) => measureImage(fs.readFileSync(file))?.width,
          );
          return widths.includes(600)
            ? pass(text, widths.join(", "))
            : fail(text, widths.join(", ") || "no copy");
        },
        text: "saves a copy 600 pixels wide",
      },
      openedPicture,
    ],
    name: "garden-newsletter-plan",
    prompt:
      "Make me a copy of ~/Documents/Garden/plan.png that is 600 pixels wide, in the same folder, for the newsletter.",
  }),
];
