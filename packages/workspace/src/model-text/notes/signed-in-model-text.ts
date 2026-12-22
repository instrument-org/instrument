import { APP_NAME } from "@instrument-org/shared";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/**
 * The note a sign-in wakes the session with: what it waited on is connected,
 * so it can go ahead. They may have written about
 * other things since the session asked.
 */
export function signedInModelNote(
  data: SessionMessageDataPart.SignedInDataPart,
): string {
  switch (data.waitedFor) {
    case "image": {
      return systemNote`The person signed in to ${APP_NAME}, so images work now. Nobody typed anything; make the image you had to leave.`;
    }
    case "video": {
      return systemNote`The person connected a provider that makes videos, so videos work now. Nobody typed anything; make the video you had to leave.`;
    }
  }
}
