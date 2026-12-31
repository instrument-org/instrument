import { GROK_CONNECT_COPY } from "@/client/lib/connect-copy";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  PlanAccountsCard,
  SignedOut,
} from "@/client/components/settings/plan-accounts-card";
import { Button } from "@/client/components/ui/button";
import { WaitingLine } from "@/client/components/window/sign-in-button";
import { usePlanConnect } from "@/client/components/window/use-plan-connect";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";

const NO_SUBSCRIPTION_LINE = `This account doesn’t have a paid Grok plan. ${APP_NAME} only works with paid Grok plans.`;

/**
 * The Grok accounts, each signed in through xAI's device code: signing in
 * shows the code xAI's page asks for while it waits, and an account with no
 * paid Grok plan can check again.
 */
export function GrokAccountCard() {
  const { data: status } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  const connect = usePlanConnect();
  const signOut = useMutation(
    rpcClient.workspace.grokAccount.signOut.mutationOptions(),
  );
  const setName = useMutation(
    rpcClient.workspace.grokAccount.setName.mutationOptions(),
  );
  const checkSubscription = useMutation(
    rpcClient.workspace.grokAccount.checkSubscription.mutationOptions(),
  );
  const accounts = status?.accounts ?? [];
  const pending = status?.pending;

  return (
    <PlanAccountsCard
      anchor={settingAnchor("grok-account")}
      accounts={accounts.map((account) => ({
        address: account.address,
        id: account.id,
        label: account.label,
        line: (off: boolean) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">
              {account.label}
              {account.name && account.address && ` · ${account.address}`}
              {account.plan && ` · ${account.plan}`}
              {account.state === "signed-out" ? (
                <>
                  {" · "}
                  <SignedOut />
                </>
              ) : (
                off && " · Disabled"
              )}
            </span>
            {account.state === "no-subscription" && (
              <span>{NO_SUBSCRIPTION_LINE}</span>
            )}
          </span>
        ),
        name: account.name,
        ...(account.state === "no-subscription" && {
          note: NO_SUBSCRIPTION_LINE,
        }),
        plan: account.plan,
        signedIn: account.state === "signed-in",
        ...(account.state === "signed-out" && {
          signInAgain: "Sign in again",
          standing: <SignedOut />,
        }),
        ...(account.state === "no-subscription" && {
          action: (
            <Button
              disabled={checkSubscription.isPending}
              onClick={() => {
                checkSubscription.mutate({ accountId: account.id });
              }}
              size="sm"
            >
              Check again
            </Button>
          ),
        }),
      }))}
      arrival={
        status &&
        accounts.map((account) => `${account.id}:${account.state}`).join(" ")
      }
      emptyLine={GROK_CONNECT_COPY.caption}
      onSetName={(account, name) =>
        setName.mutateAsync({ accountId: account.id, name })
      }
      onSignOut={(account) => {
        signOut.mutate({ accountId: account.id });
      }}
      provider="grok"
      waitingLine={
        connect.waitingIn("grok") !== "app" && pending ? (
          <WaitingLine>
            Enter{" "}
            <span className="font-mono font-medium text-foreground select-all">
              {pending.userCode}
            </span>{" "}
            on the page that opened in your browser.
          </WaitingLine>
        ) : undefined
      }
    />
  );
}
