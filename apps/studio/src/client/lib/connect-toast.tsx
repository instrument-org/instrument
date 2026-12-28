import { ProviderLead } from "@/client/components/toast-brand-leads";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { type ConnectProvider } from "@/shared/connect-outcome";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";

import { connectToast } from "./connect-copy";
import { toast } from "./toast";

/**
 * What a success leads with the logo of, so it reads apart from every other
 * toast. Instrument is its own here, not Google's, since signing in is how
 * it was reached rather than what it is.
 */
const PROVIDER_TYPES: Record<ConnectProvider, AIProviderType> = {
  chatgpt: "chatgpt-account",
  claude: "claude-account",
  grok: "grok-account",
  instrument: OUR_MODELS.providerType,
};

/**
 * Says how a connect ended in a toast, for a surface with no room of its own
 * to say it (Settings, a Sign in again started from a chat). A failure's
 * cause shows in developer mode only.
 */
export function showConnectToast(
  {
    hasPlan,
    included,
    modelName,
    outcome,
  }: ConnectResult & { hasPlan?: boolean; included?: string },
  provider: ConnectProvider,
  /** Goes through the sign-in again, offered where that may help. */
  onRetry?: () => void,
) {
  const copy = connectToast(outcome, provider, {
    hasPlan,
    included,
    modelName,
  });
  if (!copy) {
    return;
  }
  if (copy.isError) {
    toast.error(copy.title, {
      action: copy.retry && onRetry && { label: copy.retry, onClick: onRetry },
      cause: outcome.kind === "failed" ? outcome.message : undefined,
      description: copy.description,
    });
    return;
  }
  toast.success(copy.title, {
    description: copy.description,
    lead: <ProviderLead type={PROVIDER_TYPES[provider]} />,
  });
}
