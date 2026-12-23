import { type WorkspaceActorRef } from "../../machines/workspace";
import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { readDismissals } from "../dismissals";
import { isTypedByUser } from "../typed-by-user";
import { imageOfferKey, isUnmadeImage } from "../unmade-image";
import { isUnmadeVideo, videoOfferKey } from "../unmade-video";
import { getWorkspaceConfig } from "../workspace-config";
import { report } from "../reporter";
import { enqueueWake } from "./wake-queue";

/** The session an image or a video was asked for in. */
export interface MediaSession {
  chatId: ChatId;
  sessionId: StoreId.Session;
}

/** What a session can wait on a connection to make. */
type Media = "image" | "video";

/**
 * The sessions whose agent asked for something nothing connected could make,
 * for a connection the person makes anywhere but on the card their
 * conversation shows for it. Kept in memory: after a relaunch the card's own
 * button still names its session.
 */
const waiting: Record<Media, Map<string, MediaSession>> = {
  image: new Map(),
  video: new Map(),
};

const keyOf = ({ chatId, sessionId }: MediaSession) => `${chatId}:${sessionId}`;

/** Marks a session as waiting on a connection for the image or video it asked for. */
export function waitForConnection(media: Media, session: MediaSession) {
  waiting[media].set(keyOf(session), session);
}

/**
 * Says the person signed in to Instrument, which wakes every session waiting
 * on it. `forImage` is the session whose card they pressed to sign in.
 */
export function accountSignedIn(forImage?: MediaSession) {
  publisher.publish("account.signedIn", { forImage });
}

/**
 * Says the person connected a provider that makes videos, which wakes every
 * session waiting on one. `forSession` is the session whose card they pressed.
 */
export function videoProviderConnected(forSession?: MediaSession) {
  publisher.publish("videoProvider.connected", { forSession });
}

/**
 * What one part says of the session's wait: that it is the call left unmade
 * for want of a connection, that nothing is left to wake it for, or nothing
 * at all.
 */
function standingOf(
  media: Media,
  part: SessionMessagePart.Type,
): "over" | "waiting" | undefined {
  if (media === "image") {
    if (
      part.type !== "tool-generate_image" ||
      part.state !== "output-available"
    ) {
      return undefined;
    }
    if (part.output.state === "success") {
      return "over";
    }
    return isUnmadeImage(part)
      ? part.output.errorType === "no-image-model"
        ? "waiting"
        : "over"
      : undefined;
  }
  // Woken already: a sign-in from the card is heard as a new connection too.
  if (part.type === "data-signedIn" && part.data.waitedFor === "video") {
    return "over";
  }
  if (
    part.type !== "tool-generate_video" ||
    part.state !== "output-available"
  ) {
    return undefined;
  }
  if (part.output.state === "started") {
    return "over";
  }
  return isUnmadeVideo(part) ? "waiting" : undefined;
}

/**
 * The last call a connection would let a session make good on, and whether
 * the person wrote since; nothing where what it asked for was made since, or
 * kept from it for another reason.
 */
function callWaiting(
  media: Media,
  messages: SessionMessage.WithParts[],
):
  | undefined
  | {
      hasWrittenSince: boolean;
      messageId: StoreId.Message;
      partId: StoreId.Part;
    } {
  let hasWrittenSince = false;
  for (const message of messages.toReversed()) {
    for (const part of message.parts.toReversed()) {
      const standing = standingOf(media, part);
      if (standing === "over") {
        return undefined;
      }
      if (standing === "waiting") {
        return {
          hasWrittenSince,
          messageId: message.id,
          partId: part.metadata.id,
        };
      }
    }
    hasWrittenSince ||= message.role === "user" && isTypedByUser(message);
  }
  return undefined;
}

const OFFER_KEY = { image: imageOfferKey, video: videoOfferKey };

/**
 * Whether a connection wakes a session to make what it asked for. `isPressed`
 * is the person's own ask on the card, which stands whatever they wrote
 * since, but only for a card this computer's agent put up: a chat of another
 * computer is that computer's to go on with. Without it, writing since or Not
 * now on the card says they moved on.
 */
async function stillWants(
  media: Media,
  { chatId, sessionId }: MediaSession,
  { isPressed }: { isPressed: boolean },
): Promise<boolean> {
  const history = await ChatReads.history({ chatId, sessionId });
  const call = history.isOk()
    ? callWaiting(media, history.value.messages)
    : undefined;
  if (!call) {
    return false;
  }
  if (!isPressed) {
    return (
      !call.hasWrittenSince &&
      (await readDismissals())[OFFER_KEY[media](call.partId)] === undefined
    );
  }
  const writers = await ChatReads.writers({ chatId });
  return (
    writers.isOk() &&
    writers.value.get(call.messageId) === getWorkspaceConfig().deviceId
  );
}

/**
 * Wakes the sessions waiting on a connection, so the agent makes what it was
 * asked for without being asked again: the one whose card the person pressed,
 * and each other that still waits. Every ask is answered by the one
 * connection.
 */
async function wakeWaiting(
  media: Media,
  forSession: MediaSession | undefined,
  workspaceRef: WorkspaceActorRef,
) {
  const pressed = forSession && keyOf(forSession);
  const asked = new Map(waiting[media]);
  if (forSession && pressed) {
    asked.set(pressed, forSession);
  }
  waiting[media].clear();
  await Promise.all(
    [...asked].map(async ([key, session]) => {
      try {
        if (
          !(await stillWants(media, session, { isPressed: key === pressed }))
        ) {
          return;
        }
        // Joins the session's turn at its next step when it is still going.
        await enqueueWake({
          ...session,
          part: { data: { waitedFor: media }, type: "data-signedIn" },
          workspaceRef,
        });
      } catch (error) {
        report(error);
      }
    }),
  );
}

/**
 * Wakes the sessions waiting on a sign-in to Instrument for an image, or on a
 * provider that makes videos, once the person connects one.
 */
export function startSignInWake(workspaceRef: WorkspaceActorRef): void {
  void (async () => {
    for await (const { forImage } of publisher.subscribe("account.signedIn")) {
      await wakeWaiting("image", forImage, workspaceRef);
    }
  })();
  void (async () => {
    for await (const { forSession } of publisher.subscribe(
      "videoProvider.connected",
    )) {
      await wakeWaiting("video", forSession, workspaceRef);
    }
  })();
}
