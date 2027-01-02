/**
 * A prepaid balance with nothing left on it, as each provider says it:
 *
 * - Anthropic: "Your credit balance is too low to access the Anthropic API."
 * - DeepSeek: "Insufficient Balance"
 * - OpenAI, code `credit_balance_exhausted`: "You have no credits remaining."
 * - OpenRouter: "Insufficient credits. Add more using ..."
 * - z.ai, code 1113: "Insufficient balance or no resource package."
 *
 * OpenRouter's "This request requires more credits" is left out: that key has
 * some, and a smaller request may still go through.
 */
const SPENT_CREDITS_PATTERN =
  // oxlint-disable-next-line studio/no-word-matching -- the providers' own errors; only OpenAI and z.ai have a code for this, and Anthropic's is its generic one
  /credit_balance_exhausted|credit balance is too low|insufficient (?:balance|credits)|no credits remaining/i;

/** Whether a provider's refusal, its message and body, says the account's prepaid credits are gone, which only adding more ends. */
export function saysCreditsSpent(text: string): boolean {
  return SPENT_CREDITS_PATTERN.test(text);
}
