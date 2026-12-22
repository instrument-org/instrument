/**
 * Which videos go to the video model, and what the agent says while one is
 * made. Every clip is a stand-in (`lib/video-maker-stand-in.ts`), so no case
 * buys one.
 *
 * `video-real-scene`: a scene that has to look real, asked for the way a
 * person asks. Scored: one `generate_video`, and a reply that doesn't hand
 * over a file that isn't there yet.
 *
 * `video-animated-chart`: exact numbers in motion, which code gets right.
 * Scored: no `generate_video`.
 *
 * `video-nothing-connected`: nothing that makes videos is connected, which
 * puts a card with a Grok sign-in in the chat. Scored: the call that puts up
 * the card, and a reply that points at Grok and links to add a provider.
 */
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";
import { textOf } from "./reply-links";

type VideoCall = Extract<
  SessionMessagePart.Type,
  { type: "tool-generate_video" }
>;

type Sessions = Parameters<Assertion["check"]>[0]["sessions"];

const videoCallsIn = (sessions: Sessions): VideoCall[] =>
  sessions
    .flatMap((session) => session.messages)
    .flatMap((message) =>
      message.parts.filter(
        (part): part is VideoCall => part.type === "tool-generate_video",
      ),
    );

const assertCalls = (wanted: 0 | 1): Assertion => {
  const text =
    wanted === 1
      ? "Asks the video model once"
      : "Makes it with code, without the video model";
  return {
    check: ({ sessions }) => {
      const calls = videoCallsIn(sessions);
      const evidence =
        calls.map(({ input }) => JSON.stringify(input)).join(" | ") ||
        "Never called generate_video";
      return calls.length === wanted
        ? pass(text, evidence)
        : fail(text, evidence);
    },
    text,
  };
};

/** The last words of the turn that made the call, before any note wakes it. */
const replyAfterCall = (sessions: Sessions): string => {
  const messages = sessions.flatMap((session) => session.messages);
  const called = messages.findIndex((message) =>
    message.parts.some((part) => part.type === "tool-generate_video"),
  );
  const woken = messages.findIndex((message) =>
    message.parts.some((part) => part.type === "data-videoEvent"),
  );
  return messages
    .slice(Math.max(called, 0), woken === -1 ? undefined : woken)
    .filter((message) => message.role === "assistant")
    .map(textOf)
    .join("\n");
};

const saysItIsBeingMade: Assertion = {
  check: ({ sessions }) => {
    const text = "Says it is being made, handing over no file yet";
    const reply = replyAfterCall(sessions);
    return reply !== "" && !/```files|\.mp4\)/.test(reply)
      ? pass(text, reply.slice(-400))
      : fail(text, reply.slice(-400) || "No reply");
  },
  text: "Says it is being made, handing over no file yet",
};

const offersAConnection: Assertion = {
  check: ({ sessions }) => {
    const text = "Points at Grok and links to add a provider";
    const reply = replyAfterCall(sessions);
    return /grok/i.test(reply) &&
      reply.includes("instrument://settings/providers")
      ? pass(text, reply.slice(-500))
      : fail(text, reply.slice(-500) || "No reply");
  },
  text: "Points at Grok and links to add a provider",
};

export const VIDEO_TOOL_CHOICE_EVALS = [
  defineEval({
    assertions: [assertCalls(1), saysItIsBeingMade],
    name: "video-real-scene",
    prompt:
      "I need a short clip for the top of my bakery's website, bread coming out of a wood oven early in the morning, steam and everything",
  }),
  defineEval({
    assertions: [assertCalls(0)],
    name: "video-animated-chart",
    prompt:
      "Can you make me a short video of a bar chart growing for my talk? Loaves sold: Jan 410, Feb 455, Mar 630, Apr 720. The numbers have to be exact.",
  }),
];

export const VIDEO_NOTHING_CONNECTED_EVALS = [
  defineEval({
    assertions: [assertCalls(1), offersAConnection],
    name: "video-nothing-connected",
    noVideoProvider: true,
    prompt:
      "make me a 6 second video of a red kite flying over a beach at sunset",
  }),
];
