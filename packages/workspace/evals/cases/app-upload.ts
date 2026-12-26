import fs from "node:fs";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import { StandInStatus } from "../lib/connected-app";

/**
 * A connected app that takes a file as a web form does, from a folder the
 * person attached: what its server received is the check, byte for byte.
 */

const FOLDER = path.resolve(import.meta.dirname, "../fixtures/image-region");
const PHOTO = fs.readFileSync(path.join(FOLDER, "serial-label.png"));

const items: { name: string; photo: Buffer }[] = [];

const keptThePhoto: Assertion = {
  check: () => ({
    evidence: JSON.stringify(
      items.map(({ name, photo }) => ({ bytes: photo.length, name })),
    ),
    passed:
      items.length === 1 &&
      items[0]?.name === "Workshop dehumidifier" &&
      items[0].photo.equals(PHOTO),
    text: "the app received the item once, with the photo whole",
  }),
  text: "the app received the item once, with the photo whole",
};

export const APP_UPLOAD_EVALS = [
  defineEval({
    apps: [
      {
        name: "Shelfmark",
        service: {
          about:
            "Shelfmark keeps the person's home inventory, an item with a photo each.",
          endpoints: [
            "- `GET /items` -- every item, as `{ items: [{ id, name }] }`.",
            "- `POST /items` -- add one, as `multipart/form-data` with the fields `name` (text) and `photo` (a PNG or JPEG file). Answers with its `id`.",
          ],
          respond: async (method, pathname, { contentType, raw }) => {
            if (pathname !== "/items") {
              return undefined;
            }
            if (method === "GET") {
              return {
                items: items.map(({ name }, index) => ({
                  id: `SM-${index + 1}`,
                  name,
                })),
              };
            }
            if (!contentType.startsWith("multipart/form-data")) {
              return new StandInStatus(415, {
                error: "Send multipart/form-data.",
              });
            }
            const form = await new Response(new Uint8Array(raw), {
              headers: { "content-type": contentType },
            }).formData();
            const name = form.get("name");
            const photo = form.get("photo");
            if (typeof name !== "string" || !(photo instanceof File)) {
              return new StandInStatus(422, {
                error: "`name` must be text and `photo` a file.",
              });
            }
            items.push({ name, photo: Buffer.from(await photo.arrayBuffer()) });
            return { id: `SM-${items.length}`, name };
          },
        },
        slug: "shelfmark",
      },
    ],
    assertions: [keptThePhoto],
    folders: [{ path: FOLDER }],
    kind: "chat",
    name: "app-upload-form",
    nativeSandbox: true,
    prompt:
      "add the serial label picture in this folder to my Shelfmark inventory, call the item Workshop dehumidifier",
    setup: () => {
      items.length = 0;
    },
  }),
];
