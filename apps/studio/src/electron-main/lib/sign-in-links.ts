import { type ConnectProvider } from "@/shared/connect-outcome";
import { clipboard } from "electron";
import { z } from "zod";

export const SignInLinkProviderSchema = z.enum([
  "chatgpt",
  "claude",
  "grok",
  "instrument",
  "openrouter",
] satisfies (ConnectProvider | "openrouter")[]);

type SignInLinkProvider = z.output<typeof SignInLinkProviderSchema>;

// The page each provider's last sign-in opened in the browser, kept in memory
// only, so a sign-in waiting there can be finished in another browser too.
const links = new Map<SignInLinkProvider, string>();

/** Notes the page a sign-in opened, replacing the one before it. */
export function rememberSignInLink(provider: SignInLinkProvider, url: string) {
  links.set(provider, url);
}

/**
 * Puts the page the provider's last sign-in opened on the clipboard. False
 * when none has opened one since the app started.
 */
export async function copySignInLink(
  provider: SignInLinkProvider,
): Promise<boolean> {
  const url = links.get(provider);
  if (url === undefined) {
    return false;
  }
  await clipboard.writeText(url);
  return true;
}
