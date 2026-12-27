import {
  APP_NAME,
  isConnectFailureMessage,
  EMPTY_RESPONSE_MESSAGE,
  STREAM_ENDED_EARLY_MESSAGE,
} from "@instrument-org/shared";

import { type SessionMessage } from "../schemas/session/message";

type MessageError = NonNullable<SessionMessage.Assistant["metadata"]["error"]>;

interface MessageErrorDescription {
  /** A sentence naming what the user can do about it. */
  detail: string;
  /** A few words for the collapsed row. */
  summary: string;
}

/**
 * Say what went wrong in our own words.
 *
 * A provider's error text is written for whoever integrated against it, not for
 * whoever is using the product: it names the upstream model, it cites the
 * vendor's dashboard, and it offers remedies that belong to an account the user
 * does not have. None of it reaches the transcript. What reaches the transcript
 * is one of these, chosen by what the rejection was rather than by which SDK
 * class carried it, because the same condition arrives as either depending on
 * whether the provider had already sent its response headers.
 *
 * The original text is not thrown away: the list of a reply's errors shows it
 * (`replyErrorsOf`), which is where a message written for an integrator belongs.
 */
export function describeMessageError(
  error: MessageError,
): MessageErrorDescription {
  if (error.kind === "aborted" && error.reason === "timeout") {
    return {
      detail:
        "The model stopped sending anything, so this reply didn't finish. You can try again.",
      summary: "Model stopped responding",
    };
  }

  // Ahead of the classification, which is `transient`: a reply that stopped
  // partway is worth naming as that rather than as a provider problem. The
  // message is what both shapes of it keep.
  if (error.message === STREAM_ENDED_EARLY_MESSAGE) {
    return {
      detail: "The model stopped partway through its reply. Try again.",
      summary: "Reply was cut off",
    };
  }

  if (error.message === EMPTY_RESPONSE_MESSAGE) {
    return {
      detail: "The model sent back an empty reply. Try again.",
      summary: "Empty reply",
    };
  }

  const classification =
    "classification" in error ? error.classification : undefined;

  switch (classification) {
    case "auth": {
      return {
        detail:
          "The provider would not accept the request. Check the model's provider settings, or switch to another model.",
        summary: "Provider rejected the request",
      };
    }
    case "context-overflow": {
      return {
        detail:
          "This chat is longer than the model accepts. Start a new chat or switch models. For a model running on this computer, raising its context length also works.",
        summary: "Too long for this model",
      };
    }
    case "rate-limit": {
      return {
        detail:
          "The model is busy right now. Trying again in a moment usually clears it.",
        summary: "Model is busy",
      };
    }
    case "transient": {
      // The connection failed, so the provider had no say in it. The local
      // gateway relays this as a 500, which is why the status can't tell.
      if (isConnectFailureMessage(error.message)) {
        return {
          detail: `${APP_NAME} couldn't reach the model. Check your connection, then try again.`,
          summary: "Couldn't connect",
        };
      }
      return {
        detail: "The model provider had a temporary problem. Try again.",
        summary: "Provider problem",
      };
    }
    case "content-policy": {
      return {
        detail:
          "The model's provider stopped this reply under its content rules. Rewording your message, or switching to another model, can get past it.",
        summary: "Blocked by the provider's content rules",
      };
    }
    case "unsendable-content": {
      return {
        detail:
          "The model wouldn't accept something in this chat, like an attached file. Starting a new chat leaves it behind.",
        summary: "Content the model refused",
      };
    }
    case "usage-limit": {
      return {
        detail: "Try again once your limit resets, or switch to another model.",
        summary: "Usage limit reached",
      };
    }
    default: {
      break;
    }
  }

  // No classification, either because nothing named the rejection or because
  // the error never came from a provider at all.
  switch (error.kind) {
    // Only ever rendered under developer mode, which is the one place a turn
    // the user stopped themselves is worth reporting as an error.
    case "aborted": {
      return { detail: "This turn was stopped.", summary: "Stopped" };
    }
    case "api-key": {
      return {
        detail:
          "No usable API key was found for this model. Check the model's provider settings.",
        summary: "No API key",
      };
    }
    case "disk-full": {
      return {
        detail:
          "Your disk is full, so Instrument can't save its work. Free up some space, then try again.",
        summary: "Disk is full",
      };
    }
    case "repetition": {
      if (error.reasoningOnly) {
        return {
          detail:
            "The model kept thinking without replying, so Instrument stopped it. Try again, or switch to another model.",
          summary: "Model got stuck thinking",
        };
      }
      if (error.repeatedSteps) {
        return {
          detail:
            "The model got stuck repeating the same step, so Instrument stopped it. Try again, or switch to another model.",
          summary: "Model got stuck repeating itself",
        };
      }
      return {
        detail:
          "The model got stuck saying the same thing over and over, so Instrument stopped it. Try again, or switch to another model.",
        summary: "Model got stuck repeating itself",
      };
    }
    case "invalid-tool-input":
    case "no-such-tool": {
      return {
        detail: "The model asked for a tool that does not exist. Try again.",
        summary: "Invalid model request",
      };
    }
    default: {
      return {
        detail: "Try again, or start a new task.",
        summary: "Something went wrong",
      };
    }
  }
}
