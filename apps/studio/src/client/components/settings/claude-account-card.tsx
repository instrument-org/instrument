import { useSettingsAsk } from "@/client/components/settings/settings-ask";
import { openLogin } from "@/client/atoms/login-modal";
import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import { Button } from "@/client/components/ui/button";
import { Progress } from "@/client/components/ui/progress";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  NEW_ACCOUNT,
  PlanAccountsCard,
} from "@/client/components/settings/plan-accounts-card";
import { DISABLED_LINE } from "@/client/components/settings/provider-switch";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useMutation, useQuery } from "@tanstack/react-query";
import { format } from "date-fns/format";
import { capitalize } from "radashi";
import { useEffect, useState } from "react";

/** A usage window this full is worth pointing out a way past. */
const RUNNING_LOW_PERCENT = 80;

type Status = RPCOutput["claudeAccount"]["signIn"]["status"];

/**
 * The Claude accounts. One press connects one: Instrument installs its own
 * copy of Claude Code when it needs to, and the sign-in finishes on
 * Anthropic's page in the browser, or with a code from another device. Usage
 * opens on request, since reading it starts Claude Code.
 */
export function ClaudeAccountCard() {
  const { data: status } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const signOut = useMutation(
    rpcClient.claudeAccount.signOut.mutationOptions(),
  );
  const ask = useSettingsAsk();
  // The account whose usage is open.
  const [usageOf, setUsageOf] = useState<string>();
  const askedForUsage = ask?.usage === "claude-account";
  const firstSignedIn = status?.accounts.find(
    (account) => account.kind === "signed-in",
  )?.id;
  useEffect(() => {
    if (askedForUsage && firstSignedIn !== undefined) {
      setUsageOf((open) => open ?? firstSignedIn);
    }
  }, [askedForUsage, firstSignedIn]);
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
      accounts={status.accounts.map((account) => ({
        id: account.id,
        kind: account.kind,
        label: account.label,
        line: (off: boolean) => (
          <span className="block truncate">
            {off ? DISABLED_LINE : describe(account)}
          </span>
        ),
        signedIn: account.kind === "signed-in",
        ...(account.kind !== "signed-in" && { signInAgain: "Sign in again" }),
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
          <ClaudeSignInCode className="mt-2" link={status.signInLink} />
        ) : account?.kind === "signed-in" && usageOf === account.id ? (
          <PlanUsage accountId={account.id} />
        ) : null
      }
      emptyLine={emptyLine(status)}
      onCancel={() => {
        void rpcClient.claudeAccount.cancelSignIn.call({});
      }}
      onSignOut={(account) => {
        signOut.mutate({ accountId: account.id });
      }}
      provider="claude"
      readyAction={(account, size) => (
        <Button
          aria-expanded={usageOf === account.id}
          onClick={() => {
            setUsageOf(usageOf === account.id ? undefined : account.id);
          }}
          size={size}
          variant="outline"
        >
          <CaretRightIcon
            className={
              usageOf === account.id
                ? "rotate-90 transition-transform"
                : "transition-transform"
            }
          />
          Usage
        </Button>
      )}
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
    : "Pay for a Claude plan? Use it here.";
}

/** One line for where an account stands. */
function describe(account: Status["accounts"][number]) {
  switch (account.kind) {
    case "signed-in": {
      // Claude's own name ("Ultra"), or Claude Code's lowercase `pro`, `max`
      // where its text status names none.
      return [account.label, account.plan && capitalize(account.plan)]
        .filter(Boolean)
        .join(" · ");
    }
    case "signed-out": {
      return `${account.label} · Signed out`;
    }
    case "not-a-plan": {
      return "This sign-in uses an API key rather than a Claude subscription. Sign in with your Claude account.";
    }
  }
}

/** An account's usage windows, read when opened and on request. */
function PlanUsage({ accountId }: { accountId: string }) {
  const usage = useQuery({
    ...rpcClient.claudeAccount.usage.queryOptions({ input: { accountId } }),
    staleTime: 60_000,
  });
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const windows = usage.data?.windows ?? [];
  const runningLow = windows.some(
    (window) => window.used >= RUNNING_LOW_PERCENT,
  );

  return (
    <div className="mt-4 mb-2 flex flex-col gap-3">
      {usage.isPending && (
        <p className="text-sm text-muted-foreground">Reading your usage…</p>
      )}
      {windows.map((window) => (
        <div className="flex flex-col gap-1.5" key={window.label}>
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="font-medium text-foreground">
              {window.label} usage
            </span>
            <span className="text-muted-foreground tabular-nums">
              {Math.round(window.used)}% used
            </span>
          </div>
          <Progress value={window.used} />
          {window.resetsAt && (
            <p className="text-xs text-muted-foreground">
              Resets {format(new Date(window.resetsAt), "MMM d 'at' h:mm a")}
            </p>
          )}
        </div>
      ))}
      {runningLow && hasToken === false && (
        <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/50 px-3 py-2">
          <p className="text-sm text-muted-foreground">
            Running low? {APP_NAME}&apos;s own models keep you going until your
            Claude usage resets.
          </p>
          <Button
            onClick={() => {
              openLogin({ instrumentOnly: true });
            }}
            size="sm"
          >
            Try {APP_NAME}
          </Button>
        </div>
      )}
      {!usage.isPending && (
        <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
          <p>
            {usage.isError
              ? "Couldn’t read your subscription’s usage from Claude Code."
              : `Your Claude account’s usage, including outside ${APP_NAME}.`}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {usage.dataUpdatedAt > 0 && (
              <span>Updated {format(usage.dataUpdatedAt, "h:mm a")}</span>
            )}
            <Button
              aria-label="Refresh usage"
              disabled={usage.isFetching}
              onClick={() => {
                void usage.refetch();
              }}
              size="icon-sm"
              variant="ghost"
            >
              <ArrowClockwiseIcon />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
