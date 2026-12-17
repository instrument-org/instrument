import { APP_NAME } from "@instrument-org/shared";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/**
 * The note a sign-in wakes the session with: the person signed in to
 * Instrument, so what waited on it can go ahead. They may have written about
 * other things since the session asked.
 */
export function signedInModelNote(
  data: SessionMessageDataPart.SignedInDataPart,
): string {
  switch (data.waitedFor) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- one reason so far; the switch takes the next
    case "image": {
      return systemNote`The person signed in to ${APP_NAME}, so images work now. Nobody typed anything; make the image you had to leave.`;
    }
  }
}
