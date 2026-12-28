import { openSettings } from "@/client/atoms/settings-modal";
import { LineBrandIconGlyph } from "@/client/components/brand-icon";
import {
  SettingsRow,
  SettingsRowLogo,
} from "@/client/components/settings/settings-layout";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { useInstrumentConnect } from "@/client/hooks/use-connect";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { modelsHeldBack } from "@/client/lib/billing";
import { showConnectToast } from "@/client/lib/connect-toast";
import { takePlanStep } from "@/client/lib/take-plan-step";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

/**
 * Instrument, the first row of the subscriptions. Signed out it offers an
 * account, since Providers is where people look for a way to get AI working,
 * and its button is the page's one teal one, which goes straight to Google;
 * signed in it names the account and its plan, or offers the trial or the
 * plans to one with neither, and the account itself is managed on the Account page. It
 * has no more menu: Instrument can't be disabled, only signed out of.
 */
export function InstrumentAccountCard() {
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: user } = useLiveUser();
  const offerCopy = useOfferCopy({ enabled: hasToken === false });
  const google = useInstrumentConnect();

  // The app-wide dialog waits on the browser and the window says a sign-in
  // that went through; only one that didn't is this row's to say.
  const signIn = async () => {
    const result = await google.start({
      purpose: offerCopy.isTrial ? "trial" : "models",
    });
    if (result && result.outcome.kind !== "ready") {
      showConnectToast(result, "instrument", () => void signIn());
    }
  };

  if (hasToken === undefined) {
    return null;
  }

  return (
    <SettingsRow
      description={
        <span className="block truncate">
          {hasToken ? user?.email : offerCopy.line}
        </span>
      }
      lead={
        <SettingsRowLogo>
          <LineBrandIconGlyph className="size-5.5" gradient />
        </SettingsRowLogo>
      }
      title={
        <>
          {APP_NAME}
          {hasToken && <PlanChip />}
        </>
      }
    >
      {hasToken ? (
        <>
          <Button
            onClick={() => {
              openSettings({ tab: "Account" });
            }}
            size="sm"
          >
            Account
          </Button>
          <PlanStepButton />
        </>
      ) : (
        <Button
          onClick={() => {
            void signIn();
          }}
          size="sm"
          variant="brand"
        >
          {offerCopy.action}
        </Button>
      )}
    </SettingsRow>
  );
}

/** Starts the trial, or chooses a plan, for an account that has neither. */
function PlanStepButton() {
  const { data: status } = useBillingStatus();
  const action = modelsHeldBack(status, new Date())?.action;
  if (action?.kind !== "start-trial" && action?.kind !== "choose-plan") {
    return null;
  }
  return (
    <Button
      onClick={() => {
        takePlanStep(action);
      }}
      size="sm"
      variant={action.kind === "start-trial" ? "brand" : "default"}
    >
      {action.label}
    </Button>
  );
}

/** The plan's name beside Instrument's, as a small brand badge. */
function PlanChip() {
  const { data: status } = useBillingStatus();
  const name =
    status?.account.planName ??
    (status?.account.tier === "trial" ? "Free trial" : undefined);
  if (!name) {
    return null;
  }
  return (
    <Badge
      className="h-4.5 rounded-md border-0 px-1.5 py-0 text-[11px] leading-none font-semibold tracking-[0.01em]"
      variant="brand"
    >
      {name}
    </Badge>
  );
}
