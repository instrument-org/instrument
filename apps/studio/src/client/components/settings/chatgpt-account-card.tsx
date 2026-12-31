import { Button } from "@/client/components/ui/button";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  PlanAccountsCard,
  SignedOut,
} from "@/client/components/settings/plan-accounts-card";
import { useOpenUsagePage } from "@/client/hooks/use-open-usage-page";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";

const PLAN_DISABLED_LINE = `${APP_NAME} isn’t allowed to use this subscription yet`;

/**
 * The ChatGPT accounts, each signed in through OpenAI, with Manage usage
 * opening the plan's usage page.
 */
export function ChatGPTAccountCard() {
  const { data: status } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const openUsage = useOpenUsagePage("chatgpt");
  const signOut = useMutation(
    rpcClient.workspace.chatgptAccount.signOut.mutationOptions(),
  );
  const setName = useMutation(
    rpcClient.workspace.chatgptAccount.setName.mutationOptions(),
  );
  const accounts = status?.accounts ?? [];
  const manageUsage = (
    <Button
      onClick={() => {
        openUsage();
      }}
      size="sm"
    >
      Manage usage
    </Button>
  );

  return (
    <PlanAccountsCard
      anchor={settingAnchor("chatgpt-account")}
      accounts={accounts.map((account) => ({
        address: account.address,
        id: account.id,
        label: account.label,
        line: (off: boolean) => (
          <span className="block truncate">
            {account.label}
            {account.name && account.address && ` · ${account.address}`}
            {account.state === "plan-disabled" ? (
              ` · ${PLAN_DISABLED_LINE}`
            ) : account.state === "signed-out" ? (
              <>
                {" · "}
                <SignedOut />
              </>
            ) : off ? (
              " · Disabled"
            ) : (
              ""
            )}
          </span>
        ),
        name: account.name,
        ...(account.state === "plan-disabled" && { note: PLAN_DISABLED_LINE }),
        plan: account.plan,
        signedIn: account.state === "signed-in",
        ...(account.state === "signed-out" && { standing: <SignedOut /> }),
        ...(account.state !== "signed-in" && {
          signInAgain:
            account.state === "plan-disabled"
              ? "Allow subscription use"
              : "Sign in again",
        }),
      }))}
      // The accounts signed in, so the row settles in when a sign-in
      // finished in the browser lands.
      arrival={status && accounts.map((account) => account.id).join(" ")}
      emptyLine="Use your own paid ChatGPT subscription."
      headerActions={manageUsage}
      onSetName={(account, name) =>
        setName.mutateAsync({ accountId: account.id, name })
      }
      onSignOut={(account) => {
        signOut.mutate({ accountId: account.id });
      }}
      provider="chatgpt"
      // On a line of its own, an account leaves usage to the row's button.
      readyAction={(_, alone) => (alone ? manageUsage : null)}
    />
  );
}
