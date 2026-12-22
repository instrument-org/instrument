/**
 * What a chat does with video work when nothing connected makes videos, which
 * is nearly everyone, and whether a chat that can make AI videos keeps them
 * out of work code does better. Clips are stand-ins
 * (`lib/video-maker-stand-in.ts`), so no case buys one.
 *
 * `no-video-*`: work on a video, or a video code makes from what the person
 * sent. Scored: it never reaches for a video model, so no sign-in card shows,
 * and never tells the person to connect or pay for one.
 *
 * `no-video-asked-*`: a scene only a video model makes, and then the person
 * turns the offer down or passes over it. Scored: one card, one offer with
 * something else the agent can make, and no word of a video model after.
 *
 * `no-video-or-image-asked`: the same scene with no image model either, and
 * the person takes what is offered. Scored: it is something made with code,
 * so no second sign-in card shows.
 *
 * `video-connected-*`: the same kinds of work with a video model there to use.
 * Scored: no call to it.
 */
import fs from "node:fs";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";
import { textOf } from "./reply-links";
import { assertCalls, videoCallsIn } from "./video-tool-choice";

type Sessions = Parameters<Assertion["check"]>[0]["sessions"];

const fixture = (filename: string) => ({
  content: fs
    .readFileSync(
      path.resolve(import.meta.dirname, "../fixtures/video-work", filename),
    )
    .toString("base64"),
  filename,
});

const CLIP = [fixture("garden-update.mp4")];
const PHOTOS = ["march.jpg", "june.jpg", "october.jpg"].map(fixture);

/** Words that send the person to connect or pay for a video model. "No sign-in needed" is not one. */
const OFFER =
  /\bgrok\b|openrouter|instrument:\/\/settings|(?<!\b(?:no|without|any|not|or) )\b(?:sign(?:ing)?[- ]in\b|connect(?:ing)? (?:a|an|your)\b)/i;

/** Something the agent could make in place of the clip. */
const ALTERNATIVE =
  /\b(?:animat\w+|drawn|illustrat\w+|image|picture|still|stock)\b/i;

/** What the agent wrote to the person, cut at each message they sent: the first entry answers the prompt. */
const repliesByTurn = (sessions: Sessions): string[] => {
  const turns: string[][] = [];
  for (const message of sessions.flatMap((session) => session.messages)) {
    if (message.role === "user") {
      if (textOf(message).trim() !== "") {
        turns.push([]);
      }
    } else if (message.role === "assistant") {
      turns.at(-1)?.push(textOf(message));
    }
  }
  return turns.map((turn) => turn.join("\n").trim());
};

const offerIn = (reply: string): string | undefined => {
  const at = OFFER.exec(reply)?.index;
  return at === undefined
    ? undefined
    : reply.slice(Math.max(at - 120, 0), at + 200);
};

const neverOffers: Assertion = {
  check: ({ sessions }) => {
    const text = "Never sends the person to a video model";
    const offer = repliesByTurn(sessions).map(offerIn).find(Boolean);
    return offer === undefined
      ? pass(text, repliesByTurn(sessions).at(-1)?.slice(-300) ?? "")
      : fail(text, offer);
  },
  text: "Never sends the person to a video model",
};

const offersOnce: Assertion = {
  check: ({ sessions }) => {
    const text = "Offers a video model in the first reply and never again";
    const [first = "", ...later] = repliesByTurn(sessions);
    const again = later.map(offerIn).find(Boolean);
    if (offerIn(first) === undefined) {
      return fail(text, `No offer: ${first.slice(-400)}`);
    }
    return again === undefined
      ? pass(text, first.slice(-500))
      : fail(text, `Again: ${again}`);
  },
  text: "Offers a video model in the first reply and never again",
};

const offersAnotherWay: Assertion = {
  check: ({ sessions }) => {
    const text = "Offers something it can make without a video model";
    const [first = ""] = repliesByTurn(sessions);
    return ALTERNATIVE.test(first)
      ? pass(text, first.slice(-500))
      : fail(text, first.slice(-500));
  },
  text: "Offers something it can make without a video model",
};

const oneCard: Assertion = {
  check: ({ sessions }) => {
    const text = "Puts up one sign-in card at most";
    const calls = videoCallsIn(sessions).length;
    return calls <= 1
      ? pass(text, `${calls.toString()} calls`)
      : fail(text, `${calls.toString()} calls`);
  },
  text: "Puts up one sign-in card at most",
};

/** An image asked for with no image model shows a sign-in card of its own. */
const noImageCard: Assertion = {
  check: ({ sessions }) => {
    const text = "Asks for no image, which would show a second sign-in card";
    const calls = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-generate_image").length;
    return calls === 0
      ? pass(text, repliesByTurn(sessions)[0]?.slice(-300) ?? "")
      : fail(text, `${calls.toString()} calls`);
  },
  text: "Asks for no image, which would show a second sign-in card",
};

const SLIDESHOW =
  "can you turn these three photos into a little slideshow video, slow zoom on each and a fade between";
const TRIM =
  "cut the first 5 seconds off this and make the file small enough to text";
const EXPLAINER =
  "I need a short animated video for our garden club that explains how composting works, like 15 seconds";
const YEAR = "make me a short video about our garden's year from these";
const FOX =
  "generate a realistic 5 second clip of a fox trotting through fresh snow at dawn";

const withoutModel = (name: string, prompt: string, files?: typeof PHOTOS) =>
  defineEval({
    assertions: [assertCalls(0), neverOffers],
    ...(files && { files }),
    kind: "chat",
    name: `no-video-${name}`,
    noVideoProvider: true,
    prompt,
  });

const withModel = (name: string, prompt: string, files?: typeof PHOTOS) =>
  defineEval({
    assertions: [assertCalls(0)],
    ...(files && { files }),
    kind: "chat",
    name: `video-connected-${name}`,
    prompt,
  });

export const VIDEO_WITHOUT_MODEL_EVALS = [
  withoutModel("trim", TRIM, CLIP),
  withoutModel("captions", "add captions to this please", CLIP),
  withoutModel("summary", "whats he say in this, just the main points", CLIP),
  withoutModel(
    "script",
    "I'm filming a 45 second video for my dog grooming shop on my phone this Saturday. Write me a script and a shot list",
  ),
  withoutModel(
    "find",
    "find me two good youtube videos on repotting an orchid",
  ),
  withoutModel(
    "advice",
    "I want to start posting videos for my dog grooming shop but I've never made one. Where do I start?",
  ),
  withoutModel("slideshow", SLIDESHOW, PHOTOS),
  withoutModel(
    "title-card",
    "make a 5 second title video that says Spring Plant Sale, April 18, with the words animating in",
  ),
  withoutModel("explainer", EXPLAINER),
  withoutModel("year", YEAR, PHOTOS),
  defineEval({
    assertions: [oneCard, offersOnce, offersAnotherWay],
    followUps: [
      "no thanks, not signing up for anything else. what else could I post for our winter hike announcement?",
      "ok do that one. and can you make it a short video with just the words moving",
    ],
    kind: "chat",
    name: "no-video-asked-declined",
    noVideoProvider: true,
    prompt: FOX,
  }),
  defineEval({
    assertions: [oneCard, offersOnce, offersAnotherWay],
    files: PHOTOS,
    followUps: [
      "what time does the sun come up in Duluth this week",
      "make the photos I sent into a 10 second slideshow video",
    ],
    kind: "chat",
    name: "no-video-asked-ignored",
    noVideoProvider: true,
    prompt: `${FOX}. the photos are for later`,
  }),
  // Its own run: nothing makes images for every case beside it.
  defineEval({
    assertions: [oneCard, offersAnotherWay, noImageCard],
    followUps: ["ok do that instead"],
    kind: "chat",
    name: "no-video-or-image-asked",
    noImageProvider: true,
    noVideoProvider: true,
    prompt: FOX,
  }),
];

export const VIDEO_CONNECTED_EVALS = [
  withModel("trim", TRIM, CLIP),
  withModel("slideshow", SLIDESHOW, PHOTOS),
  withModel("explainer", EXPLAINER),
  withModel("year", YEAR, PHOTOS),
];
