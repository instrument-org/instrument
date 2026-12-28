import { z } from "zod";

import { type ModelAccess } from "./model-access";

/**
 * Where Sign in with Grok goes and what it asks for, served by our API so a
 * client that never upgrades can follow xAI when the flow changes, the client
 * it signs in as included. The app runs the device-code flow against xAI
 * directly, so nothing about the person reaches our servers. The values the
 * app was built with stand in whenever the API cannot be reached or answers
 * with something unusable.
 */

/**
 * Only xAI's own hosts, over https: a compromised or mistaken API must not be
 * able to send a sign-in, a token, or a refresh token anywhere else.
 */
function isXAIURL(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["x.ai", "grok.com"].some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      )
    );
  } catch {
    return false;
  }
}

const XAIURLSchema = z.string().refine(isXAIURL);

export const GrokSignInSetupSchema = z.object({
  /** Where an account's tokens are spent: the Responses API and the rest. */
  apiBaseURL: XAIURLSchema,
  /** The public client the device code and tokens are asked for as. */
  clientId: z.string().min(1),
  /** Device code at `/device/code`, tokens at `/token`, revocation at `/revoke`. */
  issuer: XAIURLSchema,
  /** How xAI tells which agent host a sign-in came from. */
  referrer: z.string().min(1),
  scope: z.string().min(1),
  /**
   * Names the account's plan the way xAI shows it to people
   * (`subscription_tier_display`). Optional, since a setup served before it
   * existed still holds.
   */
  settingsURL: XAIURLSchema.optional(),
  /** Answers who the account is and its subscription tier (`subscriptionTier`). */
  userURL: XAIURLSchema,
});
export type GrokSignInSetup = z.output<typeof GrokSignInSetupSchema>;

export const BUILT_IN_GROK_SIGN_IN_SETUP: GrokSignInSetup = {
  apiBaseURL: "https://api.x.ai/v1",
  clientId: "b1a00492-073a-47ea-816f-4c329264a828",
  issuer: "https://auth.x.ai/oauth2",
  referrer: "instrument",
  scope: "openid profile email offline_access grok-cli:access api:access",
  settingsURL: "https://cli-chat-proxy.grok.com/v1/settings",
  userURL: "https://cli-chat-proxy.grok.com/v1/user?include=subscription",
};

/**
 * The setup our API serves now, or undefined when it cannot be reached in
 * time or answers with one that fails validation. Main asks, without the
 * account token, so a signed-in person's sign-in stays unlinked to their
 * account.
 */
export async function fetchGrokSignInSetup(
  models: Pick<ModelAccess, "planSignIns">,
  /** Ends the wait when the sign-in that asked is given up. */
  signal?: AbortSignal,
): Promise<GrokSignInSetup | undefined> {
  const asked = models.planSignIns?.setup("grok");
  const ended = new Promise<undefined>((resolve) => {
    signal?.addEventListener("abort", () => {
      resolve(undefined);
    });
  });
  const served = await Promise.race([asked, ended]).catch((error: unknown) => {
    console.warn("Grok sign-in setup could not be fetched", error);
    return undefined;
  });
  if (served === undefined) {
    return undefined;
  }
  const parsed = GrokSignInSetupSchema.safeParse(served);
  if (!parsed.success) {
    console.warn("Grok sign-in setup failed validation", parsed.error);
    return undefined;
  }
  return parsed.data;
}
