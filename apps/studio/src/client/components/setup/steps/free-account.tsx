import { BrandMark } from "@/client/components/brand-mark";
import { ConnectButton } from "@/client/components/connect-button";
import { Button } from "@/client/components/ui/button";
import { useInstrumentConnect } from "@/client/hooks/use-connect";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { CONNECT_NAMES } from "@/client/lib/connect-copy";
import { cn } from "@/client/lib/utils";
import { websiteWaitCopy } from "@/client/lib/website-wait-copy";
import { type ClaimedInvite } from "@instrument-org/shared";
import {
  type SignInPurpose,
  type WebsiteWaitPlace,
} from "@/shared/website-wait";
import { APP_NAME } from "@instrument-org/shared";
import { GlobeSimpleIcon } from "@phosphor-icons/react/GlobeSimple";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { MicrophoneIcon } from "@phosphor-icons/react/Microphone";
import { type ReactNode, useState } from "react";

import { InvitePage } from "../kit/invite-page";
import { SetupFooter, SetupPage } from "../kit/setup-page";
import { SetupWebsiteWait } from "../kit/setup-website-wait";
import { lastConnection, planOf } from "../last-connection";
import { type SetupStepProps } from "../step-props";

type PerkTitle = "Dictation" | "Images" | "Web search";

const PERKS: {
  icon: ReactNode;
  line: string;
  tint: string;
  title: PerkTitle;
}[] = [
  {
    icon: <GlobeSimpleIcon />,
    line: "Fast, up-to-date answers from the web",
    tint: "bg-setup-perk-search text-setup-perk-search-ink",
    title: "Web search",
  },
  {
    icon: <MicrophoneIcon />,
    line: `Talk to ${APP_NAME} rather than typing`,
    tint: "bg-setup-perk-dictation text-setup-perk-dictation-ink",
    title: "Dictation",
  },
  {
    icon: <ImageIcon />,
    // copy: neil
    line: "ChatGPT’s image generation, in any chat",
    tint: "bg-setup-perk-images text-setup-perk-images-ink",
    title: "Images",
  },
];

/**
 * The free Instrument account, offered once a subscription or a key has
 * brought the AI: what it adds, Google, or Not now.
 */
export function FreeAccountStep({ hold, onBack, onContinue }: SetupStepProps) {
  const [plan] = useState(() => planOf(lastConnection()));
  const google = useInstrumentConnect();
  const [invite, setInvite] = useState<ClaimedInvite>();
  if (invite) {
    return <InvitePage invite={invite} onContinue={onContinue} />;
  }
  return (
    <FreeAccountPage
      footer={
        <SetupFooter
          next="none"
          onBack={
            onBack &&
            (() => {
              google.cancel();
              onBack();
            })
          }
          skip={{
            label: "Not now",
            onClick: () => {
              google.cancel();
              onContinue();
            },
          }}
        />
      }
      onSignedIn={({ outcome }) => {
        if (outcome.kind === "ready" && outcome.invite) {
          setInvite(outcome.invite);
        } else {
          onContinue();
        }
      }}
      onWaitingChange={(waiting) => {
        if (waiting) {
          hold();
        }
      }}
      place="setup"
      planName={plan && CONNECT_NAMES[plan]}
      purpose="account"
    />
  );
}

/**
 * What a free account adds, and Google to make one: setup's step, and the
 * page a feature that needs the account opens. `planName` is the
 * subscription setup just signed in to, which the line under the title names
 * and whose own search its chats use, so web search is left out beside it.
 * While the browser has Google, setup's page says so in place of the perks;
 * in the dialog the app-wide one waits over it.
 */
export function FreeAccountPage({
  fit,
  footer,
  notNow,
  onSignedIn,
  onWaitingChange,
  place = "dialog",
  planName,
  purpose,
}: {
  fit?: "dialog" | "window";
  footer?: ReactNode;
  /** Not now as a quiet link under Google's button, for a page with no footer. */
  notNow?: () => void;
  onSignedIn: (result: ConnectResult) => void;
  onWaitingChange?: (waiting: boolean) => void;
  place?: WebsiteWaitPlace;
  planName?: string;
  purpose: SignInPurpose;
}) {
  const google = useInstrumentConnect();
  const wait =
    place === "setup" && google.waiting
      ? websiteWaitCopy({ purpose, stage: "google" })
      : undefined;
  return (
    <SetupPage
      align="center"
      fit={fit}
      footer={footer}
      hero={wait && <BrandMark className="size-16" />}
      subtitle={
        wait?.line ??
        `Sign in with Google to use these features with any AI. It’s free, and ${planName ? `it doesn’t count against your ${planName} subscription` : "it doesn’t use your subscription or your key"}.`
      }
      title={wait?.title ?? `Add a free ${APP_NAME} account`}
    >
      {wait && <SetupWebsiteWait onCancel={google.cancel} wait={wait} />}
      <div
        className="mt-7 flex max-w-full flex-wrap justify-center gap-3"
        hidden={wait !== undefined}
      >
        {PERKS.filter(({ title }) => !(planName && title === "Web search")).map(
          (perk) => (
            <div
              className={cn(
                "flex min-h-35 flex-col gap-3 rounded-[20px] border bg-setup-tile p-4 dark:border-white/8",
                // Narrower in a dialog, so the three still share a row.
                fit === "dialog" ? "w-52" : "w-58",
              )}
              key={perk.title}
            >
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-[11px] [&_svg]:size-5",
                  perk.tint,
                )}
              >
                {perk.icon}
              </span>
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-medium text-foreground">
                  {perk.title}
                </p>
                <p className="text-xs text-muted-foreground">{perk.line}</p>
              </div>
            </div>
          ),
        )}
      </div>
      {/* Kept while it waits, since the answer is its to take. */}
      <div
        className="mt-8 flex flex-col items-center"
        hidden={wait !== undefined}
      >
        <ConnectButton
          className="h-10 px-5 text-base [&_svg]:size-4.5"
          onResult={(result) => {
            if (result.outcome.kind === "ready") {
              onSignedIn(result);
            }
          }}
          onWaitingChange={onWaitingChange}
          place={place}
          provider="instrument"
          purpose={purpose}
          variant="default"
        />
        {notNow && (
          <Button
            className="mt-1.5 h-9 px-5"
            onClick={notNow}
            variant="ghost-muted"
          >
            Not now
          </Button>
        )}
      </div>
    </SetupPage>
  );
}
