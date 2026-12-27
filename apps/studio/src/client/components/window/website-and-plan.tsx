import { Button } from "@/client/components/ui/button";
import {
  type PlanProvider,
  usePlanStanding,
} from "@/client/hooks/use-connected-plans";
import { APP_NAME } from "@instrument-org/shared";
import { BrowserIcon } from "@phosphor-icons/react/Browser";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { type ComponentType, type ReactNode } from "react";

import { usePlanConnect } from "./use-plan-connect";

/** The paid plans chats here can run on, as each service sells them. */
const PLAN_NAMES: Record<PlanProvider, string> = {
  chatgpt: "Plus or Pro",
  claude: "Pro or Max",
  grok: "Plus or Premium",
};

/**
 * The two things an AI service connects, each with where it stands: its
 * website, which an agent works in from a tab, and its plan, which chats
 * here run on. For the card under the connect strip's Connect and the
 * site's card from the address field's chip.
 */
export function WebsiteAndPlan({
  benefit,
  name,
  onSignIn,
  provider,
  website,
}: {
  /** What connecting the website gets the person, as the directory says it. */
  benefit: string | undefined;
  name: string;
  /** Runs once the plan's sign-in has started, for a card to close. */
  onSignIn?: () => void;
  provider: PlanProvider;
  /** The website row's end: its state, or what connects it. */
  website: ReactNode;
}) {
  const standing = usePlanStanding(provider);
  const planConnect = usePlanConnect();
  const isSigningIn = planConnect.phase(provider) !== "idle";
  return (
    <div className="divide-y divide-border">
      <ChoiceRow
        Icon={BrowserIcon}
        end={website}
        line={
          benefit === undefined
            ? `Use ${name} in your chats.`
            : `${benefit.charAt(0).toUpperCase()}${benefit.slice(1)}.`
        }
        title={`${name} website`}
      />
      <ChoiceRow
        Icon={SparkleIcon}
        end={
          standing === "connected" ? (
            <Connected />
          ) : standing === "no-plan" ? null : (
            <Button
              disabled={isSigningIn}
              onClick={() => {
                planConnect.start(provider, { where: "app" });
                onSignIn?.();
              }}
              size="xs"
              variant="secondary"
            >
              Sign in
            </Button>
          )
        }
        line={
          standing === "connected"
            ? `Chats in ${APP_NAME} can use your subscription.`
            : standing === "no-plan"
              ? `Your account has no ${PLAN_NAMES[provider]} plan.`
              : `Use your ${PLAN_NAMES[provider]} subscription for chats in ${APP_NAME}.`
        }
        title={`${name} subscription`}
      />
    </div>
  );
}

/** A row's end once its part is connected. */
export function Connected() {
  return <Done>Connected</Done>;
}

/** A row's end once its website is added and not yet checked on this computer (`isUncheckedWebApp`). */
export function Added() {
  return <Done>Added</Done>;
}

function Done({ children }: { children: string }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 text-xs text-muted-foreground">
      <CheckIcon className="size-3.5 text-brand-600 dark:text-brand-400" />
      {children}
    </span>
  );
}

function ChoiceRow({
  Icon,
  end,
  line,
  title,
}: {
  Icon: ComponentType<{ className?: string }>;
  end: ReactNode;
  line: string;
  title: string;
}) {
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-foreground/5 text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{line}</p>
      </div>
      {end === null ? null : <div className="shrink-0 pt-0.5">{end}</div>}
    </div>
  );
}
