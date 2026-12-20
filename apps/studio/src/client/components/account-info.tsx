import { BrandMark } from "@/client/components/brand-mark";
import { ConnectButton } from "@/client/components/connect-button";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsRow,
} from "@/client/components/settings/settings-layout";
import { LogOutButton } from "@/client/components/log-out-button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { TermsFooter } from "@/client/components/terms-footer";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

import { ContactErrorAlert } from "./contact-error-alert";
import { UserInfoCard } from "./user-info-card";

export function AccountInfo() {
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const {
    data: user,
    error,
    isLoading,
    refetch,
  } = useLiveUser({
    input: { staleTime: 0 },
  });

  return (
    <div className="space-y-3">
      {/* The card's Google sign-in is the window's, which says where it goes
          once it went through, so the card moves on when the token lands. */}
      {user?.id ? (
        <UserInfoCard />
      ) : hasToken ? (
        <>
          {!user && error && (
            <ContactErrorAlert
              onRetry={() => {
                void refetch();
              }}
              title="Connection error"
              writeup={{
                text: `Settings › Instrument account couldn’t load the account: ${error.message}`,
                title: "Account didn’t load",
              }}
            >
              {error.message}
            </ContactErrorAlert>
          )}
          {/* Signed in with no account read yet, or none that will read: the
              row still has the way out. */}
          <SettingsCard>
            <SettingsRow
              description={
                isLoading ? <Skeleton className="mt-1 h-3.5 w-48" /> : undefined
              }
              lead={
                isLoading ? (
                  <Skeleton className="size-10 shrink-0 rounded-full" />
                ) : undefined
              }
              title={
                isLoading ? (
                  <Skeleton className="h-4 w-32" />
                ) : (
                  `${APP_NAME} account`
                )
              }
              {...settingAnchor("account")}
            >
              <LogOutButton size="sm" />
            </SettingsRow>
          </SettingsCard>
        </>
      ) : (
        <SettingsCard {...settingAnchor("account")}>
          <div className="flex flex-col items-center px-6 pt-12 pb-8 text-center">
            <BrandMark className="size-16 drop-shadow-md" />
            <p className="mt-6 font-serif text-[22px] leading-7 font-medium">
              Sign in to {APP_NAME}
            </p>
            <p className="mt-1.5 max-w-88 text-sm text-pretty text-muted-foreground">
              {/* copy: neil */}
              A free account adds web search, dictation and image generation to
              any AI you use.
            </p>
            <div className="mt-7">
              <ConnectButton
                className="h-10 px-5 text-base"
                provider="instrument"
                purpose="account"
                variant="default"
              />
            </div>
            <TermsFooter className="mt-8" />
          </div>
        </SettingsCard>
      )}
    </div>
  );
}
