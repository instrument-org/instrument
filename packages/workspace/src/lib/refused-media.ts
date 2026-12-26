import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { APICallError, type ModelMessage } from "ai";
import { alphabetical } from "radashi";

import crypto from "node:crypto";

import { type SessionMessage } from "../schemas/session/message";
import {
  classifyProviderError,
  refusesOneFile,
} from "./classify-provider-error";
import { mapModelMessageParts } from "./model-message-parts";

/**
 * Media a provider refused, kept out of later requests.
 *
 * Every check before a request reads headers and end markers, so bytes that
 * pass all of them can still be refused: a PNG whose pixel data no inflater
 * accepts measures fine and ends with its `IEND`. The refused part is already
 * in the records, and every request after replays it, so without this one
 * such part ends the conversation.
 *
 * A refusal blames the media its request newly carried, by the digest of the
 * bytes that went out, recorded on the reply that was refused
 * (`refusedMedia`). The blame is a guess until a request without that media
 * is accepted: the request right after the refused reply leaves the media
 * out, and the blame stands from then on only if that request's reply
 * finished without an error (`standingRefusals`). So a wrong guess costs one
 * request, and a right one keeps the media out of every later request, with
 * no probe.
 *
 * One request can newly carry several files with only one of them at fault,
 * and the person can move the chat to a model that takes what the last one
 * refused. So a refusal covers the media where it was, not the file: read
 * again by a later call, the same bytes are sent again, and refused again they
 * are blamed again.
 */
export function mediaDigest(bytes: Buffer) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * The digests every request leaves out, read from the stored history, each
 * with the tool calls made since it was last refused: past the first of them,
 * the media is there because it was read again.
 *
 * A refused reply's blame applies to the request right after it, which has no
 * assistant message after the refused one yet. Once there is one, the blame
 * stands only if that message, the reply to the request sent without the
 * media, finished without an error. One refused for other media adds that to
 * what the next request leaves out, so refusals in a row end.
 */
export function standingRefusals(
  messages: readonly SessionMessage.WithParts[],
) {
  const replies = alphabetical(
    messages.filter((message) => message.role === "assistant"),
    (message) => message.id,
  );
  const standing: StandingRefusals = new Map();
  replies.forEach((reply, index) => {
    const refused = reply.metadata.refusedMedia ?? [];
    const next = replies
      .slice(index + 1)
      .find(({ metadata }) => !metadata.refusedMedia?.length);
    if (refused.length > 0 && (next === undefined || isAccepted(next))) {
      const callsSince = new Set(
        replies
          .slice(index + 1)
          .flatMap(({ parts }) =>
            parts.flatMap((part) =>
              "toolCallId" in part ? [part.toolCallId] : [],
            ),
          ),
      );
      for (const digest of refused) {
        standing.set(digest, callsSince);
      }
    }
  });
  return standing;
}

type StandingRefusals = Map<string, ReadonlySet<string>>;

/**
 * The media a failed request's error is worth blaming on, by digest.
 *
 * A refusal naming one file the provider could not take blames what the
 * request newly carried, or all the media in it when none of that is new. A
 * 400 the classifier cannot name blames what is new too, when the model is the
 * one whose reply last accepted this conversation: its wording is one we have
 * not matched, and that is what changed since. A wrong guess is one extra request, since the blame needs
 * the next request accepted to stand.
 *
 * A limit on the request's media as a whole names no one file. A 400 right
 * after a model switch may be the older history the new model refuses, so it
 * blames nothing either, unless the model was only taken to read images: then
 * any of them may be what it refuses.
 */
export async function blamedMedia({
  error,
  history,
  messages,
  model,
}: {
  error: unknown;
  history: readonly SessionMessage.WithParts[];
  messages: ModelMessage[];
  model: AIGatewayModel.Type;
}): Promise<string[]> {
  if (refusesOneFile(error)) {
    // With no new file to be the one, it is an older one another model took,
    // and blaming none of them would have every later request refused.
    const carried = await newlyCarried(messages);
    return carried.length > 0 ? carried : digestsIn(messages);
  }
  const refusals = model.assumesImageInput ? [400, 422] : [400];
  if (
    !APICallError.isInstance(error) ||
    !refusals.includes(error.statusCode ?? 0) ||
    classifyProviderError(error).kind !== "unknown"
  ) {
    return [];
  }
  const accepted = alphabetical(
    history.filter(isAccepted),
    (message) => message.id,
  ).at(-1);
  if (accepted !== undefined && isFrom(accepted, model)) {
    return newlyCarried(messages);
  }
  return model.assumesImageInput ? digestsIn(messages) : [];
}

/**
 * The media a request newly carried: past its last assistant message, which
 * is the reply to the latest request accepted, so the result of the call that
 * reply made or the user's new message. Media left out with a note is no
 * longer media, so a retry refused again names nothing.
 */
function newlyCarried(messages: ModelMessage[]) {
  const lastReply = messages.findLastIndex(
    (message) => message.role === "assistant",
  );
  return digestsIn(messages.slice(lastReply + 1));
}

/** Whether a request carried an image a model could refuse to take. */
export async function carriesImage(messages: ModelMessage[]) {
  let found = false;
  await mapModelMessageParts(messages, {
    media: ({ mediaType }) => {
      found ||= mediaType?.startsWith("image/") ?? false;
      return { state: "unchanged" };
    },
  });
  return found;
}

/**
 * The model as this chat knows it: without image input once it has answered
 * here that it takes none (`refusedImageInput`), whatever its list said. It
 * keeps to that model, so the images are there again for another.
 */
export function modelAsRefused(
  model: AIGatewayModel.Type,
  messages: readonly SessionMessage.WithParts[],
): AIGatewayModel.Type {
  const refused = messages.some(
    (message) =>
      message.role === "assistant" &&
      message.metadata.refusedImageInput === true &&
      isFrom(message, model),
  );
  return refused
    ? {
        ...model,
        features: model.features.filter((feature) => feature !== "inputImage"),
      }
    : model;
}

/** Whether a reply is from this model, through the same provider. */
function isFrom(message: SessionMessage.WithParts, model: AIGatewayModel.Type) {
  if (message.role !== "assistant") {
    return false;
  }
  const asked = message.metadata.aiGatewayModel;
  return asked === undefined
    ? message.metadata.modelId === model.canonicalId
    : asked.canonicalId === model.canonicalId &&
        asked.params.provider === model.params.provider;
}

/** Leave out the media a provider refused, everywhere it was before it was read again. */
export async function dropRefusedMedia(
  messages: ModelMessage[],
  refusals: Readonly<StandingRefusals>,
) {
  if (refusals.size === 0) {
    return messages;
  }
  const standing = new Map(refusals);
  const kept: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role === "assistant" && typeof message.content !== "string") {
      for (const part of message.content) {
        for (const [digest, callsSince] of standing) {
          if (part.type === "tool-call" && callsSince.has(part.toolCallId)) {
            standing.delete(digest);
          }
        }
      }
    }
    kept.push(
      ...(await mapModelMessageParts([message], {
        media: ({ bytes, mediaType }) =>
          bytes !== undefined && standing.has(mediaDigest(bytes))
            ? {
                note: `[${mediaType ?? "Media"} omitted: the model's provider refused the request that carried it. If other files were in that request, one of those may be the one it refused: read this one again, by itself, to send it once more. If it is omitted again, convert it to another format and read that, or tell the user it could not be sent.]`,
                state: "dropped",
              }
            : { state: "unchanged" },
      })),
    );
  }
  return kept;
}

/** A reply the model finished, to a request the provider accepted. */
function isAccepted(message: SessionMessage.WithParts) {
  return (
    message.role === "assistant" &&
    message.metadata.error === undefined &&
    message.metadata.finishedAt !== undefined
  );
}

async function digestsIn(messages: ModelMessage[]) {
  const digests = new Set<string>();
  await mapModelMessageParts(messages, {
    media: ({ bytes }) => {
      if (bytes !== undefined) {
        digests.add(mediaDigest(bytes));
      }
      return { state: "unchanged" };
    },
  });
  return [...digests];
}
