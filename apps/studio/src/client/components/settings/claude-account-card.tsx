import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  ClaudeUsageMeters,
  limitResets,
} from "@/client/components/settings/claude-usage-meters";
import {
  NEW_ACCOUNT,
  PlanAccountsCard,
  SignedOut,
} from "@/client/components/settings/plan-accounts-card";
import {
  DISABLED_LINE,
  useProviderSwitch,
} from "@/client/components/settings/provider-switch";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { capitalize } from "radashi";

/** How long a read of an account's usage stands while Settings is opened again. */
const USAGE_STALE_MS = 60_000;

type Status = RPCOutput["claudeAccount"]["signIn"]["status"];
/**
 * The Claude accounts. One press connects one: Instrument installs its own
 * copy of Claude Code when it needs to, and the sign-in finishes on
 * Anthropic's page in the browser, or with a code from another device. How
 * much each account has used is read as the page opens, under the query the
 * model picker reads too, and the last read shows until the next is in.
 */
export function ClaudeAccountCard() {
  const { data: status } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const signOut = useMutation(
    rpcClient.claudeAccount.signOut.mutationOptions(),
  );
  const setName = useMutation(
    rpcClient.claudeAccount.setName.mutationOptions(),
  );
  const providerSwitch = useProviderSwitch();
  const accounts = status?.accounts ?? [];
  const usages = useQueries({
    queries: accounts.map((account) => ({
      ...rpcClient.claudeAccount.usage.queryOptions({
        input: { accountId: account.id },
      }),
      enabled:
        account.kind === "signed-in" &&
        providerSwitch.isRead &&
        !providerSwitch.isOff(account.id),
      gcTime: Infinity,
      staleTime: USAGE_STALE_MS,
    })),
  });
  const now = new Date();
  if (!status) {
    return null;
  }

  const installing = status.install?.state === "downloading";
  const known = (id: string | undefined) =>
    status.accounts.some((account) => account.id === id);
  // A sign-in started somewhere else, or the install before one.
  const waitingFor =
    status.signingIn || installing
      ? known(status.signingInTo)
        ? status.signingInTo
        : NEW_ACCOUNT
      : undefined;

  return (
    <PlanAccountsCard
      anchor={settingAnchor("claude-account")}
      accounts={status.accounts.map((account, index) => ({
        address: account.address,
        id: account.id,
        kind: account.kind,
        label: account.label,
        line: (off: boolean) => (
          <span className="block truncate">
            {off
              ? DISABLED_LINE
              : describe(
                  account,
                  limitResets(usages[index]?.data?.windows, now),
                )}
          </span>
        ),
        name: account.name,
        ...(account.kind === "not-a-plan" && { note: NOT_A_PLAN_LINE }),
        ...(account.kind === "signed-in" &&
          account.plan && { plan: capitalize(account.plan) }),
        signedIn: account.kind === "signed-in",
        standing:
          account.kind === "signed-out" ? (
            <SignedOut />
          ) : (
            limitResets(usages[index]?.data?.windows, now)
          ),
        ...(account.kind !== "signed-in" && { signInAgain: "Sign in again" }),
        // A read that failed shows no meters.
        ...(account.kind === "signed-in" &&
          !usages[index]?.isError && {
            usage: (
              <ClaudeUsageMeters
                now={now}
                windows={usages[index]?.data?.windows}
              />
            ),
          }),
      }))}
      arrival={status.accounts
        .map((account) => `${account.id}:${account.kind}`)
        .join(" ")}
      detail={(account) =>
        status.signingIn &&
        status.signInLink &&
        (account === undefined
          ? !known(status.signingInTo)
          : status.signingInTo === account.id) ? (
          <ClaudeSignInCode className="-mt-1.5" link={status.signInLink} />
        ) : null
      }
      emptyLine={emptyLine(status)}
      onCancel={() => {
        void rpcClient.claudeAccount.cancelSignIn.call({});
      }}
      onSetName={(account, name) =>
        setName.mutateAsync({ accountId: account.id, name })
      }
      onSignOut={(account) => {
        signOut.mutate({ accountId: account.id });
      }}
      provider="claude"
      waitingFor={waitingFor}
      waitingLine={
        installing || status.finishing || status.install?.state === "failed"
          ? emptyLine(status)
          : undefined
      }
    />
  );
}

/** Where the install or a sign-in stands, else what connecting gives. */
function emptyLine(status: Status) {
  if (status.install?.state === "downloading") {
    const { received, total } = status.install;
    const percent = total > 0 ? Math.round((received / total) * 100) : 0;
    return `Getting Claude Code ready, ${percent}% done.`;
  }
  if (status.finishing) {
    return "Connecting your Claude account.";
  }
  if (status.install?.state === "failed") {
    return `Claude Code didn’t install: ${status.install.failed}`;
  }
  return status.kind === "not-installed" && !status.canInstall
    ? `Claude Code doesn’t run on this computer, so ${APP_NAME} can’t use a Claude subscription here.`
    : "Use your own paid Claude subscription.";
}

const NOT_A_PLAN_LINE =
  "This sign-in uses an API key rather than a Claude subscription. Sign in with your Claude account.";

/** The line of the one account there is, with when it has room again once it reached a limit. */
function describe(
  account: Status["accounts"][number],
  resetsWhen: string | undefined,
) {
  switch (account.kind) {
    case "signed-in": {
      // Claude's own name ("Ultra"), or Claude Code's lowercase `pro`, `max`
      // where its text status names none.
      return [
        account.label,
        account.name && account.address,
        account.plan && capitalize(account.plan),
        resetsWhen,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "signed-out": {
      return (
        <>
          {account.label}
          {account.name && account.address && ` · ${account.address}`}
          {" · "}
          <SignedOut />
        </>
      );
    }
    case "not-a-plan": {
      return NOT_A_PLAN_LINE;
    }
  }
}
