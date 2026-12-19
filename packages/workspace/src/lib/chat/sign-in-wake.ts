import { type WorkspaceActorRef } from "../../machines/workspace";
import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { readDismissals } from "../dismissals";
import { isTypedByUser } from "../typed-by-user";
import { imageOfferKey, isUnmadeImage } from "../unmade-image";
import { getWorkspaceConfig } from "../workspace-config";
import { enqueueWake } from "./wake-queue";

/** The session an image was asked for in. */
export interface ImageSession {
  chatId: ChatId;
  sessionId: StoreId.Session;
}

/**
 * The sessions whose agent asked for an image nothing connected could make,
 * for a sign-in to Instrument the person starts anywhere but on the card
 * their conversation shows for it. Kept in memory: after a relaunch the
 * card's own button still names its session.
 */
const waiting = new Map<string, ImageSession>();

const keyOf = ({ chatId, sessionId }: ImageSession) => `${chatId}:${sessionId}`;

/** Marks a session as waiting on a sign-in for the image it asked for. */
export function waitForSignIn(chatId: ChatId, sessionId: StoreId.Session) {
  waiting.set(keyOf({ chatId, sessionId }), { chatId, sessionId });
}

/**
 * Says the person signed in to Instrument, which wakes every session waiting
 * on it. `forImage` is the session whose card they pressed to sign in.
 */
export function accountSignedIn(forImage?: ImageSession) {
  publisher.publish("account.signedIn", { forImage });
}

/**
 * The image a sign-in would let a session make: the last it asked for that
 * was made or kept from it for want of an account or a plan, where that one
 * found nothing to make it with. Also whether the person wrote since.
 */
function imageWaitingOnSignIn(messages: SessionMessage.WithParts[]):
  | undefined
  | {
      hasWrittenSince: boolean;
      messageId: StoreId.Message;
      partId: StoreId.Part;
    } {
  let hasWrittenSince = false;
  for (const message of messages.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (
        part.type !== "tool-generate_image" ||
        part.state !== "output-available"
      ) {
        continue;
      }
      if (part.output.state === "success") {
        return undefined;
      }
      if (isUnmadeImage(part)) {
        return part.output.errorType === "no-image-model"
          ? {
              hasWrittenSince,
              messageId: message.id,
              partId: part.metadata.id,
            }
          : undefined;
      }
    }
    hasWrittenSince ||= message.role === "user" && isTypedByUser(message);
  }
  return undefined;
}

/**
 * Whether a sign-in wakes a session to make its image. `isPressed` is the
 * person's own ask on the card, which stands whatever they wrote since, but
 * only for a card this computer's agent put up: a chat of another computer
 * is that computer's to go on with. Without it, writing since or Not now on
 * the card says they moved on from the image.
 */
async function wantsItsImage(
  { chatId, sessionId }: ImageSession,
  { isPressed }: { isPressed: boolean },
): Promise<boolean> {
  const history = await ChatReads.history({ chatId, sessionId });
  const image = history.isOk()
    ? imageWaitingOnSignIn(history.value.messages)
    : undefined;
  if (!image) {
    return false;
  }
  if (!isPressed) {
    return (
      !image.hasWrittenSince &&
      (await readDismissals())[imageOfferKey(image.partId)] === undefined
    );
  }
  const writers = await ChatReads.writers({ chatId });
  return (
    writers.isOk() &&
    writers.value.get(image.messageId) === getWorkspaceConfig().deviceId
  );
}

/**
 * Wakes the sessions waiting on a sign-in once the person signs in, so the
 * agent makes the image without being asked again: the one whose card they
 * pressed, and each other that still waits. Every ask is answered by the one
 * sign-in.
 */
export function startSignInWake(workspaceRef: WorkspaceActorRef): void {
  void (async () => {
    for await (const { forImage } of publisher.subscribe("account.signedIn")) {
      const pressed = forImage && keyOf(forImage);
      const asked = new Map(waiting);
      if (forImage && pressed) {
        asked.set(pressed, forImage);
      }
      waiting.clear();
      await Promise.all(
        [...asked].map(async ([key, session]) => {
          try {
            if (
              !(await wantsItsImage(session, { isPressed: key === pressed }))
            ) {
              return;
            }
            // Joins the session's turn at its next step when it is still going.
            await enqueueWake({
              ...session,
              part: { data: { waitedFor: "image" }, type: "data-signedIn" },
              workspaceRef,
            });
          } catch (error) {
            getWorkspaceConfig().captureException(error);
          }
        }),
      );
    }
  })();
}
