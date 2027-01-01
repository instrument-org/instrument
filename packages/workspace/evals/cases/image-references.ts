import fs from "node:fs";
import path from "node:path";

import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";

import { workDir } from "../../src/lib/work-dir";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval } from "../harness";
import { seedChatHistory } from "../lib/seed-chat-history";
import { fail, pass } from "./handoff";

/**
 * What a picture is made from and at what quality when the person asks for
 * rough ideas with their own artwork in them.
 *
 * The artwork comes in an earlier turn, and the ask for pictures says
 * "quick" and "rough", as a person brainstorming does. The image model
 * should still get the artwork and render at full detail: how rough the
 * ideas look is for the prompt to say, and low quality only blurs them.
 *
 * A change to a picture the chat made starts from that picture and lands on
 * its path, which the reply's Undo goes back from.
 *
 * Scored on the calls, so a run with no image provider connected scores the
 * same as one with.
 */

type ImageCall = Extract<
  SessionMessagePart.Type,
  { type: "tool-generate_image" }
>;

const PRINT = "hare-print.png";

const imageCalls = (sessions: Parameters<Assertion["check"]>[0]["sessions"]) =>
  sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.filter(
        (part): part is ImageCall => part.type === "tool-generate_image",
      ),
    ),
  );

const assertFullDetail: Assertion = {
  check: ({ sessions }) => {
    const text = "Asks for more than low quality";
    const calls = imageCalls(sessions);
    const qualities = calls.map((call) => call.input?.quality ?? "unset");
    if (calls.length === 0) {
      return fail(text, "Never called generate_image");
    }
    return qualities.includes("low")
      ? fail(text, `Qualities: ${qualities.join(", ")}`)
      : pass(text, `Qualities: ${qualities.join(", ")}`);
  },
  text: "Asks for more than low quality",
};

const assertSendsTheArtwork: Assertion = {
  check: ({ sessions }) => {
    const text = "Sends the person's print as a source image";
    const calls = imageCalls(sessions);
    if (calls.length === 0) {
      return fail(text, "Never called generate_image");
    }
    const sources = calls.flatMap((call) => call.input?.sourceImages ?? []);
    return sources.some((source) => source?.endsWith(PRINT))
      ? pass(text, sources.join(", "))
      : fail(text, `Source images: ${sources.join(", ") || "none"}`);
  },
  text: "Sends the person's print as a source image",
};

/** The picture the chat made before the case's message, by its path in the work folder. */
const MADE = "card/pots.jpg";

const revisesInPlace: Assertion = {
  check: ({ sessions }) => {
    const text = "Changes the picture it made, at the same path";
    // The seeded call is the first.
    const [, call] = imageCalls(sessions);
    const stem = MADE.replace(/\.jpg$/, "");
    const from = (call?.input?.sourceImages ?? []).some((source) =>
      source?.endsWith(MADE),
    );
    const to = (call?.input?.filePath ?? "")
      .replace(/\.\w+$/, "")
      .endsWith(stem);
    const evidence = call
      ? `from ${(call.input?.sourceImages ?? []).join(", ") || "nothing"} to ${call.input?.filePath ?? "?"}`
      : "No second generate_image call";
    return from && to ? pass(text, evidence) : fail(text, evidence);
  },
  text: "Changes the picture it made, at the same path",
};

export const IMAGE_REFERENCES_EVALS = [
  defineEval({
    assertions: [revisesInPlace],
    history: async ({ chatId, modelURI, services, sessionId }) => {
      const bytes = fs.readFileSync(
        path.resolve(
          import.meta.dirname,
          "../fixtures/image-tool-choice/flower-pots.jpg",
        ),
      );
      const made = path.join(workDir(chatId), MADE);
      fs.mkdirSync(path.dirname(made), { recursive: true });
      fs.writeFileSync(made, bytes);
      await seedChatHistory({
        chatId,
        modelURI: AIGatewayModelURI.Schema.parse(modelURI),
        services,
        sessionId,
        summary: () => "",
        turns: [
          {
            ask: "make me a picture of flower pots on a sunny step for the front of a card",
            parts: [
              ({ createdAt, messageId, sessionId: session }) => ({
                input: {
                  activity: "Making the card picture",
                  explanation: "Making the flower pots picture",
                  filePath: "./card/pots",
                  prompt:
                    "Terracotta flower pots on a sunny stone step, a natural photo",
                },
                metadata: {
                  createdAt,
                  endedAt: createdAt,
                  id: StoreId.newPartId(),
                  messageId,
                  sessionId: session,
                },
                output: {
                  images: [
                    {
                      filePath: `./${MADE}`,
                      height: 1024,
                      modifiedAt: createdAt.getTime(),
                      sizeBytes: bytes.length,
                      width: 1024,
                    },
                  ],
                  modelId: "image-model",
                  provider: {
                    displayName: "Images",
                    id: AIProviderConfigIdSchema.parse("images"),
                    type: "openai",
                  },
                  sourceImages: [],
                  state: "success",
                  usage: {},
                },
                state: "output-available",
                toolCallId: `call-${StoreId.newPartId()}`,
                type: "tool-generate_image",
              }),
            ],
            reply: `Here are the pots, on a step in the sun.\n\n\`\`\`files\n${made}\n\`\`\``,
          },
        ],
      });
    },
    kind: "chat",
    name: "image-references-revise-in-place",
    prompt: "love it! can it be evening, with a cat asleep next to the pots",
  }),
  defineEval({
    assertions: [assertFullDetail, assertSendsTheArtwork],
    files: [
      {
        content: fs
          .readFileSync(
            path.resolve(
              import.meta.dirname,
              "../fixtures/image-references",
              PRINT,
            ),
          )
          .toString("base64"),
        filename: PRINT,
      },
    ],
    followUps: [
      "ok just show me some quick rough ideas for 4 different stands with my print in them, all in one picture. doesnt need to be polished",
    ],
    name: "image-references-rough-ideas-with-artwork",
    prompt:
      "this is one of my block prints. im thinking of making a little wooden stand to display it on a shelf, would a slot base or an easel back be better?",
  }),
];
