import { openLogin } from "@/client/atoms/login-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import { BrandMark } from "@/client/components/brand-mark";
import { ConnectButton } from "@/client/components/connect-button";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsRow,
} from "@/client/components/settings/settings-layout";
import { LogOutButton } from "@/client/components/log-out-button";
import { InstrumentSignInCheck } from "@/client/components/studio-modals/instrument-log-in";
import { Skeleton } from "@/client/components/ui/skeleton";
import { TermsFooter } from "@/client/components/terms-footer";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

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

  // The card holds through its own Google sign-in, as the log-in dialog's
  // page does: the token lands partway through it, and a card taken down
  // then would end the sign-in before it says where it goes (the toast, a
  // plan, a billing notice). `connecting` runs from the press to the answer,
  // `signedIn` from a sign-in that went through until its account is read.
  const [connecting, setConnecting] = useState(false);
  const [signedIn, setSignedIn] = useState<ConnectResult>();
  const holding = connecting || signedIn !== undefined;

  return (
    <div className="space-y-3">
      {signedIn && (
        <InstrumentSignInCheck
          onFinish={() => {
            setSignedIn(undefined);
          }}
          onNext={(next) => {
            setSignedIn(undefined);
            openLogin(
              { after: { next, result: signedIn }, instrumentOnly: true },
              () => {
                openSettings({ tab: "Account" });
              },
            );
          }}
          result={signedIn}
        />
      )}
      {user?.id && !holding ? (
        <UserInfoCard />
      ) : hasToken && !holding ? (
        <>
          {!user && error && (
            <ContactErrorAlert
              onRetry={() => {
                void refetch();
              }}
              title="Connection error"
            >
              {error.message}
            </ContactErrorAlert>
          )}
          {/* Logged in with no account read yet, or none that will read: the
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
          <div
            className="flex flex-col items-center px-6 pt-12 pb-8 text-center"
            inert={signedIn !== undefined}
          >
            <BrandMark className="size-16 drop-shadow-md" />
            <p className="mt-6 font-serif text-[22px] leading-7 font-medium">
              Log in to {APP_NAME}
            </p>
            <p className="mt-1.5 max-w-88 text-sm text-pretty text-muted-foreground">
              A free account adds web search, dictation and image generation to
              any AI you use.
            </p>
            <div className="mt-7">
              <ConnectButton
                className="h-10 px-5 text-base"
                onResult={(result) => {
                  // Set together, so the card never drops between them.
                  setConnecting(false);
                  if (result.outcome.kind === "ready") {
                    setSignedIn(result);
                  }
                }}
                onWaitingChange={(waiting) => {
                  if (waiting) {
                    setConnecting(true);
                  }
                }}
                provider="instrument"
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
