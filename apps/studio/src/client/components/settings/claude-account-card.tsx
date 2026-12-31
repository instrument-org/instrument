import { useSettingsAsk } from "@/client/components/settings/settings-ask";
import { openLogin } from "@/client/atoms/login-modal";
import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import { Alert } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { UsageMeter } from "@/client/components/settings/usage-meter";
import { describeWhen } from "@/client/lib/billing";
import {
  NEW_ACCOUNT,
  PlanAccountsCard,
  SignedOut,
} from "@/client/components/settings/plan-accounts-card";
import { DISABLED_LINE } from "@/client/components/settings/provider-switch";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useMutation, useQuery } from "@tanstack/react-query";
import { timeOfDay } from "@/client/lib/date-words";
import { capitalize } from "radashi";
import { useState } from "react";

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
  // The usage an ask names opens while its account is signed in, and again at
  // the next ask.
  const askedAccount = status?.accounts.find(({ id }) => id === ask?.usage);
  const [answeredAsk, setAnsweredAsk] = useState<number>();
  if (ask && askedAccount?.kind === "signed-in" && ask.n !== answeredAsk) {
    setAnsweredAsk(ask.n);
    setUsageOf(askedAccount.id);
  }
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
            {!off ? (
              describe(account)
            ) : status.accounts.length === 1 ? (
              DISABLED_LINE
            ) : (
              <>{describe(account)} · Disabled</>
            )}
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
          <ClaudeSignInCode className="-mt-1.5" link={status.signInLink} />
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
      readyAction={(account) => (
        <Button
          aria-expanded={usageOf === account.id}
          onClick={() => {
            setUsageOf(usageOf === account.id ? undefined : account.id);
          }}
          size="sm"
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
    : "Use your own paid Claude subscription.";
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
      return (
        <>
          {account.label}
          {" · "}
          <SignedOut />
        </>
      );
    }
    case "not-a-plan": {
      return "This sign-in uses an API key rather than a Claude subscription. Sign in with your Claude account.";
    }
  }
}

/** An account's usage windows, as last read, and read again on request. */
function PlanUsage({ accountId }: { accountId: string }) {
  const usage = useQuery(
    rpcClient.workspace.models.live.claudeUsage.experimental_liveOptions({
      input: { accountId },
    }),
  );
  const readAgain = useMutation(
    rpcClient.workspace.models.readClaudeUsage.mutationOptions(),
  );
  const reading = usage.data?.reading;
  const isUnread =
    usage.isError ||
    readAgain.isError ||
    (usage.data?.failed === true && !readAgain.isSuccess);
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const windows = reading?.windows ?? [];
  const runningLow = windows.some(
    (window) => window.used >= RUNNING_LOW_PERCENT,
  );

  return (
    <div className="flex flex-col border-t border-foreground/6">
      {usage.isPending && (
        <p className="pt-3 text-caption text-muted-foreground">
          Reading your usage…
        </p>
      )}
      {windows.map((window) => (
        <UsageMeter
          className="border-b border-foreground/6"
          detail={
            window.resetsAt
              ? `Resets ${describeWhen(new Date(window.resetsAt), new Date())}`
              : undefined
          }
          key={window.label}
          label={`${window.label} usage`}
          percent={window.used}
        />
      ))}
      {runningLow && hasToken === false && (
        <Alert className="mt-3" role="note" variant="note">
          <div className="col-start-2 flex items-center justify-between gap-4">
            <p className="text-pretty">
              Running low? Use {APP_NAME}’s AI models until your Claude usage
              resets.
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
        </Alert>
      )}
      {!usage.isPending && (
        <div className="flex items-center justify-between gap-4 pt-2 text-caption text-muted-foreground">
          <p>
            {isUnread
              ? "Couldn’t read your subscription’s usage from Claude Code."
              : `Your Claude account’s usage, including outside ${APP_NAME}.`}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {reading && (
              <span>Updated {timeOfDay(new Date(reading.readAt))}</span>
            )}
            <Button
              aria-label="Refresh usage"
              disabled={readAgain.isPending}
              onClick={() => {
                readAgain.mutate({ accountId });
              }}
              size="icon-sm"
              variant="ghost-muted"
            >
              <ArrowClockwiseIcon />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
