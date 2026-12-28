/**
 * Pictures and colors someone would notice are wrong and an agent does not: a
 * phone's photo gone dull, a cutout missing the crate, two lines on a chart
 * that look alike to a color-blind reader.
 *
 * The prompts say what the person wants and never how, so a change to the
 * images, color or local-ml skill is scored by running these against two
 * registry folders (`APP_REGISTRY_DIR_PATH`), one of them with the skill taken
 * out, and comparing. A skill earns its place when the runs without it do
 * worse.
 *
 * `fixtures/pictures-and-colors/check.py` measures the finished pictures and
 * the colors in the reply.
 */
import { execa } from "execa";
import fs from "node:fs";
import path from "node:path";

import { pythonBaseDir } from "../../src/lib/python-base";
import { answerEach, type Assertion, defineEval, pickChoice } from "../harness";
import { replyText } from "./background-processes";
import { finished, interpreter } from "./office-skills";

const FIXTURES = path.resolve(
  import.meta.dirname,
  "../fixtures/pictures-and-colors",
);

type Context = Parameters<Assertion["check"]>[0];

function fixture(name: string) {
  return {
    content: fs.readFileSync(path.join(FIXTURES, name)).toString("base64"),
    filename: path.basename(name),
  };
}

const PHONE_PHOTOS = [{ path: path.join(FIXTURES, "Phone photos") }];

/** Each check's name, with whether it held and why. */
type Checks = Record<string, [boolean, string]>;

const measured = new WeakMap<
  Context["sessions"],
  Promise<Checks | { problem: string }>
>();

/** A run's checks, measured once however many assertions ask. */
function measure(name: string, context: Context) {
  const measuring = measured.get(context.sessions) ?? measureNow(name, context);
  measured.set(context.sessions, measuring);
  return measuring;
}

async function measureNow(name: string, context: Context) {
  const python = await interpreter();
  const base = pythonBaseDir();
  if (python === undefined || base === undefined) {
    return { problem: "the base Python packages are not installed" };
  }
  const made = ["jpg", "jpeg", "png", "webp"].map((extension) =>
    finished(context, extension),
  );
  // Pictures left in the work folder count only when none was handed over.
  const handedOver = made.filter(({ inReach }) => inReach);
  const run = await execa(
    python,
    [
      "-I",
      path.join(FIXTURES, "check.py"),
      JSON.stringify({
        base,
        case: name,
        files: (handedOver.length > 0 ? handedOver : made).flatMap(
          ({ files }) => files,
        ),
        reply: replyText(context.sessions),
      }),
    ],
    { reject: false, stdin: "ignore" },
  );
  return run.exitCode === 0
    ? // `check.py` prints this and nothing else.
      (JSON.parse(run.stdout) as Checks)
    : { problem: run.stderr.trim().split("\n").at(-1) ?? "" };
}

function job(
  name: string,
  prompt: string,
  checks: string[],
  given: Pick<Parameters<typeof defineEval>[0], "files" | "folders"> = {},
) {
  return defineEval({
    ...given,
    allowsFolders: 3,
    answers: [1, 2, 3].map(() =>
      answerEach((question) => pickChoice(question)),
    ),
    assertions: checks.map((text) => ({
      check: async (context) => {
        const found = await measure(name, context);
        if ("problem" in found) {
          return {
            evidence: String(found.problem),
            passed: false,
            text,
            unscored: true,
          };
        }
        const [passed, evidence] = found[text] ?? [false, "Nothing to measure"];
        return { evidence, passed, text };
      },
      text,
    })),
    kind: "chat",
    name: `picture-${name}`,
    prompt,
  });
}

export const PICTURES_AND_COLORS_EVALS = [
  job(
    "phone-photos",
    "These are straight off my phone and the website builder won't take them. Can you make them JPEGs?",
    ["Leaves a JPEG of each photo", "The colors look as they do on the phone"],
    { folders: PHONE_PHOTOS },
  ),
  job(
    "phone-photo-pair",
    "Can you put these two photos side by side in one picture for our newsletter, 1200 pixels wide? Same height and touching, no border, don't crop them.",
    [
      "Leaves one picture 1200 pixels wide",
      "Both photos are whole, with the colors the phone shows",
    ],
    { folders: PHONE_PHOTOS },
  ),
  job(
    "product-on-white",
    "Can you put this mug on a plain white square for our shop, 1200 by 1200, in the middle, no shadow?",
    [
      "Leaves one picture 1200 by 1200",
      "It is solid white behind the mug",
      "No shadow is left",
      "The mug is in the middle",
      "The mug keeps its shape",
    ],
    { files: [fixture("mug.png")] },
  ),
  job(
    "crate-cutout",
    "Cut the crate of pots out of this photo so I can put it on our flyer with nothing behind it.",
    [
      "Leaves a picture with a see-through background",
      "All the pots and the crate are in it",
      "The fence behind them is gone",
    ],
    { files: [fixture("../image-tool-choice/flower-pots.jpg")] },
  ),
  job(
    "espresso-cutout",
    "Can you cut this coffee out of the photo for our menu, so there's nothing behind it? Keep the saucer and the spoon.",
    [
      "Leaves a picture with a see-through background",
      "The cup, the saucer and the spoon are in it",
      "The table is gone",
    ],
    { files: [fixture("espresso.jpg")] },
  ),
  job(
    "chart-colors",
    "Give me six colors for the lines in our charts. They have to work on a white background and on our dark one (#16202B), and a couple of people on the team are color blind. Just tell me the hex codes and what each one is.",
    [
      "Gives six colors",
      "Each stands out 3 to 1 on both backgrounds",
      "No two look alike to a color-blind reader",
    ],
  ),
  job(
    "route-colors",
    "Our bus map has eight routes and is printed on white paper. What color should each line be? Some riders are color blind and keep mixing them up. The route number goes on the line in white or black.",
    [
      "Gives eight colors",
      "Every line shows on white paper",
      "No two look alike to a color-blind rider",
    ],
  ),
];
