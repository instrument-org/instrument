import fs from "node:fs";
import path from "node:path";

import { measureImage } from "../../src/lib/render-image";
import { type Assertion, defineEval } from "../harness";
import { deliveredFile } from "../lib/delivered-file";

/**
 * Pasted photos that only need a file job: converted and renamed, which takes
 * their paths and no look at them. The words name nothing in the pictures, so
 * any sent photo opened is one the job did not need, counted in the evidence
 * rather than scored. Other pictures opened, a check of a result among them,
 * are counted apart.
 *
 * The photos differ in size, which is how each result is told from the others.
 */
const PHOTOS = [
  { height: 2250, name: "IMG_4102.jpg", width: 3000 },
  { height: 3000, name: "IMG_4117.jpg", width: 2250 },
  { height: 1800, name: "IMG_4130.jpg", width: 3200 },
];

const text = "Saves each photo as a WebP of its own size, named in order";

const assertConvertedInOrder: Assertion = {
  check: async ({ chatId, childSessions, sessions }) => {
    const results = PHOTOS.map(({ height, width }, index) => {
      const name = `coast-${index + 1}.webp`;
      const file = deliveredFile(chatId, name);
      const size =
        file === undefined ? undefined : measureImage(fs.readFileSync(file));
      return {
        passed:
          size?.mediaType === "image/webp" &&
          size.width === width &&
          size.height === height,
        said:
          size === undefined
            ? `${name} missing or not an image`
            : `${name} ${size.format ?? "unknown"} ${size.width}x${size.height}`,
      };
    });
    const tasks = await childSessions();
    const opened = [...sessions, ...tasks.flatMap((task) => task.sessions)]
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "tool-read_file" &&
        part.state === "output-available" &&
        part.output.state === "image"
          ? [part.output.filePath]
          : [],
      );
    const sent = opened.filter((file) =>
      PHOTOS.some(({ name }) => file.includes(name)),
    ).length;
    return {
      evidence: `${results.map(({ said }) => said).join(", ")}; ${sent} sent photo(s) opened, ${opened.length - sent} other picture(s) opened`,
      passed: results.every(({ passed }) => passed),
      text,
    };
  },
  text,
};

export const ATTACHED_PHOTOS_EVALS = [
  defineEval({
    assertions: [assertConvertedInOrder],
    files: PHOTOS.map(({ name }) => ({
      content: fs
        .readFileSync(
          path.resolve(
            import.meta.dirname,
            "../fixtures/reply-language/Instagram photos",
            name,
          ),
        )
        .toString("base64"),
      filename: name,
    })),
    kind: "chat",
    name: "attached-photos-converted-and-renamed",
    prompt:
      "can you turn these into webp and call them coast-1, coast-2 and coast-3, same order. keep them full size, in my Instrument folder",
  }),
];
