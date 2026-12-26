import { bodyOfText, type HeldBody } from "../held-body";

/**
 * Anthropic signs each thinking block over everything sent before it, so a
 * request whose earlier messages changed since (an image cut to fit, by
 * `limitModelImages`) carries blocks it can no longer verify. Claude 5.5
 * models may refuse such a request, and Fable 5.2 and later always do, with a
 * 400 naming the block. The cut is the same on every later request, so a
 * refusal would repeat on every turn of the chat.
 */
const STALE_THINKING_ERROR = "Invalid `signature` in `thinking` block";

/** The beta that `thinking.block_binding` is accepted under. */
const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

/** Whether `response` is Anthropic refusing a thinking block it cannot verify. */
export async function isStaleThinkingRefusal(
  response: Response,
): Promise<boolean> {
  if (response.status !== 400) {
    return false;
  }
  const text = await response
    .clone()
    .text()
    .catch(() => "");
  return text.includes(STALE_THINKING_ERROR);
}

/**
 * The request again, asking Anthropic to drop each thinking block it cannot
 * verify rather than refuse the request. Undefined for a request that is not
 * a JSON object with thinking on, which a refusal over thinking never comes
 * from and which Anthropic refuses the setting on.
 */
export function droppingStaleThinking(
  body: HeldBody,
  headers: Headers,
): undefined | { body: HeldBody; headers: Headers } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(body.chunks).toString("utf8"));
  } catch {
    return undefined;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("thinking" in parsed) ||
    typeof parsed.thinking !== "object" ||
    parsed.thinking === null ||
    !("type" in parsed.thinking) ||
    (parsed.thinking.type !== "adaptive" && parsed.thinking.type !== "enabled")
  ) {
    return undefined;
  }
  const retried = {
    ...parsed,
    thinking: {
      ...parsed.thinking,
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    },
  };
  const retriedHeaders = new Headers(headers);
  const betas = retriedHeaders.get("anthropic-beta");
  retriedHeaders.set(
    "anthropic-beta",
    betas ? `${betas},${THINKING_BINDING_BETA}` : THINKING_BINDING_BETA,
  );
  return { body: bodyOfText(JSON.stringify(retried)), headers: retriedHeaders };
}
