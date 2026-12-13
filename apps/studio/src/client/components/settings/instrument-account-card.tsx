import { openLogin } from "@/client/atoms/login-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import { LineBrandIconGlyph } from "@/client/components/brand-icon";
import {
  SettingsRow,
  SettingsRowLogo,
} from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

/**
 * Instrument, the first row of the subscriptions. Logged out it offers an
 * account, since Providers is where people look for a way to get AI working,
 * and its button is the page's one teal one; logged in it names the account
 * and its plan, and the account itself is managed on the Account page. It
 * has no more menu: Instrument can't be disabled, only logged out of.
 */
export function InstrumentAccountCard() {
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: user } = useLiveUser();
  const offerCopy = useOfferCopy({ enabled: hasToken === false });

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
        <Button
          onClick={() => {
            openSettings({ tab: "Account" });
          }}
          size="sm"
        >
          Account
        </Button>
      ) : (
        <Button
          onClick={() => {
            openLogin({ instrumentOnly: true }, () => {
              openSettings({ tab: "Providers" });
            });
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

/**
 * The plan's name beside Instrument's: a pale teal chip lit along its top
 * edge, its word in dark teal, and in dark mode a muted teal fill under
 * light words.
 */
function PlanChip() {
  const { data: status } = useBillingStatus();
  const name =
    status?.account.planName ??
    (status?.account.tier === "trial" ? "Free trial" : undefined);
  if (!name) {
    return null;
  }
  return (
    <span className="inline-flex h-4.5 shrink-0 items-center rounded-md bg-linear-to-b from-[#e9f3f0] to-[#d3e6e0] px-1.5 text-[11px] leading-none font-semibold tracking-[0.01em] text-brand-700 shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_0_0_0.5px_rgb(14_120_105/0.28),0_0.5px_1px_rgb(10_74_66/0.12)] dark:from-brand-500/40 dark:to-brand-500/30 dark:text-brand-100 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),inset_0_0_0_0.5px_rgb(108_168_156/0.4)]">
      {name}
    </span>
  );
}
