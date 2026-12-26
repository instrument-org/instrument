import { createHash } from "node:crypto";

/**
 * A Responses provider hands a model's reasoning back encrypted, to be sent
 * along with every later request of the chat, and can read it only under the
 * account or key that made it. Once the person signs in to another account,
 * replaces the key, or the provider retires its own, the same items are
 * refused on every turn of the chat.
 *
 * The refusals these match, each as a provider has been seen to send it:
 *
 * - OpenAI by key and behind a ChatGPT account: `invalid_encrypted_content`,
 *   "The encrypted content for item rs_… could not be verified. Reason:
 *   Encrypted content could not be decrypted or parsed." A gateway in front
 *   of OpenAI can wrap it as JSON inside its own message, quotes escaped.
 *   `thinking_signature_invalid` is a second code.
 * - xAI, with no code of its own for it: `{"code": "Client specified an invalid
 *   argument", "error": "Could not decrypt the provided encrypted_content. …"}`
 * - OpenCode Zen: "reasoning `encrypted_content` was not issued to this
 *   caller"
 */
const UNREADABLE_REASONING_ERRORS = [
  /\\*"code\\*"\s*:\s*\\*"(?:invalid_encrypted_content|thinking_signature_invalid)\\*"/,
  // oxlint-disable-next-line studio/no-word-matching -- xAI's own error, whose `code` is the one every bad argument gets
  /Could not decrypt the provided encrypted_content/,
  // oxlint-disable-next-line studio/no-word-matching -- OpenCode Zen's own error, which carries no code but `invalid_request_error`
  /reasoning `encrypted_content` was not issued to this caller/,
];

/** Whether an error's JSON text is a provider refusing reasoning it cannot read. */
export function namesUnreadableReasoning(text: string): boolean {
  return UNREADABLE_REASONING_ERRORS.some((error) => error.test(text));
}

/** Whether `response` is a provider refusing reasoning it cannot read. */
export async function isUnreadableReasoningRefusal(
  response: Response,
): Promise<boolean> {
  if (response.status !== 400) {
    return false;
  }
  const text = await response
    .clone()
    .text()
    .catch(() => "");
  return namesUnreadableReasoning(text);
}

/**
 * A Responses request's JSON without its encrypted reasoning, and a digest of
 * each item dropped. `unreadable` limits the drop to the digests in it.
 * Undefined when there is nothing to drop.
 *
 * A reasoning item goes whole: with nothing stored, OpenAI looks for one left
 * without its encrypted content by id and answers that it is not found. The
 * ids of the messages and tool calls that stay go too, since OpenAI refuses a
 * message whose id belongs to reasoning the request lacks ("provided without
 * its required 'reasoning' item"). A tool call and its result are paired by
 * `call_id`, which stays.
 */
export function withoutEncryptedReasoning(
  text: string,
  unreadable?: ReadonlySet<string>,
): undefined | { dropped: string[]; text: string } {
  let request: unknown;
  try {
    request = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (
    typeof request !== "object" ||
    request === null ||
    !("input" in request) ||
    !Array.isArray(request.input)
  ) {
    return undefined;
  }
  const dropped: string[] = [];
  const input = request.input.filter((item: unknown) => {
    const digest = encryptedReasoningDigest(item);
    if (digest === undefined || (unreadable && !unreadable.has(digest))) {
      return true;
    }
    dropped.push(digest);
    return false;
  });
  if (dropped.length === 0) {
    return undefined;
  }
  return {
    dropped,
    text: JSON.stringify({ ...request, input: input.map(withoutItemId) }),
  };
}

function encryptedReasoningDigest(item: unknown): string | undefined {
  return typeof item === "object" &&
    item !== null &&
    "type" in item &&
    item.type === "reasoning" &&
    "encrypted_content" in item &&
    typeof item.encrypted_content === "string"
    ? createHash("sha256").update(item.encrypted_content).digest("base64")
    : undefined;
}

function withoutItemId(item: unknown): unknown {
  if (
    typeof item !== "object" ||
    item === null ||
    !("id" in item) ||
    !(
      ("role" in item && item.role === "assistant") ||
      ("type" in item && item.type === "function_call")
    )
  ) {
    return item;
  }
  const { id: _id, ...rest } = item;
  return rest;
}
