import { openReportDialog } from "@/client/atoms/report-dialog";
import { openSettings } from "@/client/atoms/settings-modal";
import { AccountInfo } from "@/client/components/account-info";
import {
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { StateArrival } from "@/client/components/state-arrival";
import { UsageMeter } from "@/client/components/settings/usage-meter";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { displayLocale } from "@/client/lib/display-locale";
import {
  describeDate,
  describeDay,
  describeWhen,
  freeAllowancePause,
  type HostedFeature,
  includedFeatures,
  noticeWriteup,
  offersTrial,
  scheduledPlanChange,
  subscribedPlan,
  subscriptionEndsAt,
} from "@/client/lib/billing";
import { openAccount, openPlans } from "@/client/lib/billing-website";
import { feedbackReport } from "@/client/lib/problem-reports";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { SETTINGS_SECTIONS } from "@/shared/instrument-screens";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useQuery } from "@tanstack/react-query";

type Status = RPCOutput["billing"]["status"];

/**
 * Settings > Account: who is signed in, then one card with the plan's name
 * over how much of its limits is used, as percentages and reset times. It
 * shows no price, and a date only when the plan is about to end or change.
 * Choosing, changing, keeping and paying for the plan all happen on the
 * website: the plans for an account with none, the account's page for one
 * with a subscription. A ChatGPT, Claude or Grok account is a provider, signed
 * in to on AI providers, so the page ends with a row that opens it there.
 */
// copy: neil
const PLAN_HEADING = "Your plan";

export function AccountSection() {
  const { isSignedIn } = useBillingStatus();
  return (
    <SettingsPageBody>
      <SettingsPageHead title={SETTINGS_SECTIONS.account} />
      <AccountInfo />
      {isSignedIn && <PlanAndLimits />}
      <SubscriptionsPointer />
    </SettingsPageBody>
  );
}

/** Where to sign in to ChatGPT, Claude or Grok, which people look for here. */
function SubscriptionsPointer() {
  return (
    <SettingsCard>
      <SettingsRow
        description="Sign in to your own paid AI subscription."
        title="ChatGPT, Claude and Grok"
      >
        <Button
          onClick={() => {
            openSettings({ tab: "Providers" });
          }}
          size="sm"
        >
          {SETTINGS_SECTIONS.providers}
        </Button>
      </SettingsRow>
    </SettingsCard>
  );
}

function PlanAndLimits() {
  const { data: status, error, isLoading, refetch } = useBillingStatus();

  if (isLoading) {
    return (
      <SettingsSection title={PLAN_HEADING}>
        <SettingsCard>
          <SettingsRow
            description={<Skeleton className="mt-1 h-3.5 w-64" />}
            title={<Skeleton className="h-4 w-48" />}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  if (!status) {
    return (
      <SettingsSection title={PLAN_HEADING}>
        <SettingsCard>
          <SettingsRow
            {...settingAnchor("plan")}
            description={error?.message ?? "Try again in a moment."}
            title="Couldn’t load your plan"
          >
            <Button
              onClick={() => {
                void refetch();
              }}
              size="sm"
            >
              Try again
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    );
  }

  return <PlanGroup status={status} />;
}

const ACCESS_REVOKED = {
  line: `Get in touch with the ${APP_NAME} team.`,
  title: `${APP_NAME} isn’t available on this account`,
};

function PlanGroup({ status }: { status: Status }) {
  const { data: offer } = useQuery(rpcClient.billing.offer.queryOptions());
  const now = new Date();
  const { account, subscription } = status;
  const plan = subscribedPlan(status, offer);
  const change = scheduledPlanChange(status, offer);
  // The plan settles in when a change made on the website lands as the
  // window takes focus.
  const arrival = [
    account.tier,
    account.state,
    account.paymentDue,
    subscriptionEndsAt(status)?.toISOString(),
    subscription?.scheduledChange?.plan,
  ].join(" ");

  if (account.state === "access-revoked") {
    return (
      <SettingsSection title={PLAN_HEADING}>
        <StateArrival state={arrival}>
          <SettingsCard>
            <SettingsRow
              {...settingAnchor("plan")}
              data-billing-row="access-revoked"
              description={ACCESS_REVOKED.line}
              title={ACCESS_REVOKED.title}
            >
              <Button
                onClick={() => {
                  openReportDialog(
                    feedbackReport({
                      surface: "access-revoked",
                      tag: "other",
                      writeup: noticeWriteup(ACCESS_REVOKED, account.state),
                    }),
                  );
                }}
                size="sm"
              >
                Contact support
              </Button>
            </SettingsRow>
            <SettingsRow
              data-billing-row="billing"
              description="Your card and invoices, in Stripe"
              title="Payment method and invoices"
            >
              <Button onClick={openAccount} size="sm">
                Manage billing
              </Button>
            </SettingsRow>
          </SettingsCard>
        </StateArrival>
      </SettingsSection>
    );
  }

  // A plan someone else pays for has no subscription of the person's own,
  // so it has nothing to change or pay for here.
  if (subscription || account.tier === "paid") {
    const endsAt = subscriptionEndsAt(status);
    const name = account.planName ?? plan?.name;
    const paymentFailed = account.state === "payment-failed";
    const paymentDue = paymentFailed || account.paymentDue === true;
    return (
      <SettingsSection title={PLAN_HEADING}>
        <StateArrival state={arrival}>
          <SettingsCard>
            {paymentDue && (
              <SettingsRow
                data-billing-row="payment-failed"
                description={
                  paymentFailed
                    ? `${APP_NAME}’s AI is paused until it does.`
                    : "Update your card to keep your plan."
                }
                lead={
                  <SettingsRowIcon className="bg-warning-500/10 text-warning-700 dark:text-warning-300">
                    <WarningIcon />
                  </SettingsRowIcon>
                }
                title="Your payment didn’t go through"
              >
                <Button onClick={openAccount} size="sm">
                  Update card
                </Button>
              </SettingsRow>
            )}
            <SettingsRow
              {...settingAnchor("plan")}
              data-billing-row="plan"
              description={
                paymentFailed
                  ? "Payment overdue"
                  : endsAt
                    ? `Ends ${describeDate(endsAt, now)}`
                    : change
                      ? `Switches to ${change.name} on ${describeDate(change.at, now)}. You keep ${name ?? "this plan"} until then.`
                      : undefined
              }
              title={name ?? (subscription ? "Your subscription" : "Your plan")}
            >
              {/* A plan changes only once it's paid up, so the card comes first. */}
              {!subscription || paymentDue ? null : (
                <Button onClick={openAccount} size="sm">
                  {endsAt || change ? "Keep my plan" : "Manage plan"}
                </Button>
              )}
            </SettingsRow>
            <UsageMeters status={status} />
          </SettingsCard>
        </StateArrival>
      </SettingsSection>
    );
  }

  const trialEndsAt = status.trial.endsAt
    ? new Date(status.trial.endsAt)
    : undefined;
  const isTrial = account.tier === "trial" && status.trial.state !== "ended";
  const offerTrial = offersTrial(status);
  const freePause = freeAllowancePause(status, now);
  const actions = (
    <Button
      onClick={() => {
        openPlans(undefined, { isTrial: offerTrial });
      }}
      size="sm"
      variant={offerTrial ? "brand" : "default"}
    >
      {offerTrial ? "Start free trial" : "Choose a plan"}
    </Button>
  );
  return (
    <SettingsSection title={PLAN_HEADING}>
      <StateArrival state={arrival}>
        <SettingsCard>
          {freePause && (
            // Something to know, not something broken, so it is plain.
            <SettingsRow
              data-billing-row="free-paused"
              lead={
                <SettingsRowIcon>
                  <InfoIcon />
                </SettingsRowIcon>
              }
              title={`You’ve used your free ${listFeatures(freePause.features)} ${
                freePause.resetsAt
                  ? `until ${describeDate(freePause.resetsAt, now)}`
                  : "for now"
              }.`}
            >
              {actions}
            </SettingsRow>
          )}
          <SettingsRow
            {...settingAnchor("plan")}
            data-billing-row="plan"
            description={
              isTrial
                ? trialEndsAt
                  ? `Ends ${describeDay(trialEndsAt)}`
                  : undefined
                : freeAccountLine(status, offer?.trial)
            }
            title={
              isTrial
                ? "Free trial"
                : offerTrial
                  ? // copy: jeremy
                    `Start a free trial of ${APP_NAME}’s AI`
                  : account.tier === "free"
                    ? "Free account"
                    : "No plan"
            }
          >
            {isTrial ? (
              <Button
                onClick={() => {
                  openPlans();
                }}
                size="sm"
              >
                Choose a plan
              </Button>
            ) : (
              !freePause && actions
            )}
          </SettingsRow>
          <UsageMeters
            endShown={Boolean(isTrial && trialEndsAt)}
            status={status}
          />
        </SettingsCard>
      </StateArrival>
    </SettingsSection>
  );
}

/** What each free feature is called in a sentence. */
const FEATURE_WORDS = {
  decisions: "suggestions",
  dictation: "dictation",
  images: "images",
  models: `${APP_NAME}’s models`,
  search: "web search",
} satisfies Record<HostedFeature, string>;

/**
 * What starting the trial adds while it can be started; otherwise what an
 * account with no plan includes, as the platform answers for it, and that a
 * plan adds Instrument's models.
 */
function freeAccountLine(
  status: Status,
  trial: RPCOutput["billing"]["offer"]["trial"] | undefined,
) {
  const included = includedFeatures(status);
  if (offersTrial(status)) {
    // Under a title that offers the trial, so it says what the trial adds.
    return (
      trial &&
      `Get access to ${APP_NAME}’s AI models with a ${trial.days}-day free trial${trial.cardRequired ? "" : ", no card required"}.`
    );
  }
  const adds = `A plan adds ${APP_NAME}’s AI models.`;
  return [
    included.length > 0 &&
      // British English lists take no comma before "and", as app copy does.
      `Includes ${new Intl.ListFormat("en-GB").format(included.map((feature) => FEATURE_WORDS[feature]))}.`,
    adds,
  ]
    .filter(Boolean)
    .join(" ");
}

/** "web search, images and suggestions" */
function listFeatures(features: HostedFeature[]) {
  return new Intl.ListFormat(displayLocale, {
    style: "long",
    type: "conjunction",
  }).format(features.map((feature) => FEATURE_WORDS[feature]));
}

/**
 * How much of the plan's limits is used, under the plan in its card.
 * `endShown` is whether the plan's row already says when the trial ends.
 */
function UsageMeters({
  endShown = false,
  status,
}: {
  endShown?: boolean;
  status: Status;
}) {
  const now = new Date();
  if (status.account.tier === "trial") {
    if (status.trial.state !== "active") {
      return null;
    }
    const endsAt = status.trial.endsAt
      ? new Date(status.trial.endsAt)
      : undefined;
    return (
      <UsageMeter
        className="px-4"
        detail={
          endShown
            ? "Ends sooner if it’s used up"
            : endsAt
              ? `Ends ${describeDay(endsAt)}, or when it’s used up`
              : "Ends when it’s used up"
        }
        label="Free trial"
        percent={status.trial.percentUsed ?? 0}
      />
    );
  }
  // The free allowance's window is said in Plan, only once it is spent.
  if (status.windows.length === 0 || status.account.tier === "free") {
    return null;
  }
  return status.windows.map((window) => (
    <UsageMeter
      className="px-4"
      detail={
        window.resetsAt
          ? `Resets ${describeWhen(new Date(window.resetsAt), now)}`
          : "Starts with your next message"
      }
      key={window.key}
      label={window.label}
      percent={window.percentUsed}
    />
  ));
}
