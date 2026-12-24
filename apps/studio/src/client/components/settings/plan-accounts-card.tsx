import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { ProviderLead } from "@/client/components/toast-brand-leads";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { StateArrival } from "@/client/components/state-arrival";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import {
  SettingsRow,
  SettingsRowLogo,
  SettingsRowUnder,
} from "@/client/components/settings/settings-layout";
import {
  DisableItem,
  ProviderMoreMenu,
  useProviderSwitch,
} from "@/client/components/settings/provider-switch";
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { cn } from "@/client/lib/utils";
import {
  SignInButton,
  SignInWaitingLine,
  WaitingLine,
} from "@/client/components/window/sign-in-button";
import { usePlanConnect } from "@/client/components/window/use-plan-connect";
import { type SignInDestinationOrLink } from "@/client/components/window/use-sign-in-landing";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { type ReactNode, useState } from "react";

import { type settingAnchor } from "./settings-index";

/** Which button started a sign-in: an account's, or the one adding a new one. */
export const NEW_ACCOUNT = "new";

/** One account of a plan, as its row shows it. */
export interface PlanCardAccount {
  id: string;
  label: string;
  /** Signed in and usable, so it can be disabled and enabled. */
  signedIn: boolean;
  /** Its line, given whether it is disabled. */
  line: (off: boolean) => ReactNode;
  /** The label of the button that signs it in again, when it needs one. */
  signInAgain?: string;
  /** What else it needs, in place of a sign-in, such as checking its plan again. */
  action?: ReactNode;
}

const NAMES: Record<PlanProvider, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
};

/** “Signed out” in an account's line, in the ink of a sign-in to redo. */
export function SignedOut() {
  return (
    <span className="text-warning-700 dark:text-warning-300">Signed out</span>
  );
}

/**
 * A plan's accounts as a row of the subscriptions' card, laid out like
 * `ProviderConfigListItem` so it reads as one of the providers: the mark, a
 * name and a line, and at the right the more menu, then the row's button.
 * One account reads like any other row; several each get a line of their own
 * under the name, and adding another is in the more menu. Sign out forgets
 * an account, and its button sits where a pass through Settings can catch
 * it, so it asks first.
 */
export function PlanAccountsCard<Account extends PlanCardAccount>({
  accounts,
  anchor,
  arrival,
  detail,
  emptyLine,
  headerActions,
  onCancel,
  onSignOut,
  provider,
  readyAction,
  waitingFor,
  waitingLine,
}: {
  accounts: Account[];
  /** The row's `settingAnchor`, where a search for it lands. */
  anchor: ReturnType<typeof settingAnchor>;
  /** What settles the row in when it changes, such as a sign-in landing. */
  arrival: string | undefined;
  /** What goes under an account's line, such as its usage. */
  detail?: (account: Account | undefined) => ReactNode;
  /** The line while no account is signed in. */
  emptyLine: ReactNode;
  /** After the more menu while there are several accounts. */
  headerActions?: ReactNode;
  /** Gives up a sign-in this row did not start; the row's own cancels as it started. */
  onCancel?: () => void;
  onSignOut: (account: Account) => void;
  provider: PlanProvider;
  /**
   * What a signed-in, enabled account offers after its more menu. `alone` is
   * whether it is the plan's one account, so it has the row to itself.
   */
  readyAction?: (account: Account, alone: boolean) => ReactNode;
  /**
   * The account a sign-in under way is for, or `NEW_ACCOUNT`, when one this
   * row did not start is under way.
   */
  waitingFor?: string;
  /** The line while a sign-in waits, when it says more than where to finish it. */
  waitingLine?: ReactNode;
}) {
  const connect = usePlanConnect();
  const providerSwitch = useProviderSwitch();
  const name = NAMES[provider];
  const waitingIn = connect.waitingIn(provider);
  // Which button started it, while a sign-in this card started is under way.
  const [pressed, setPressed] = useState<string>(NEW_ACCOUNT);
  const waiting = waitingIn === undefined ? (waitingFor ?? null) : pressed;
  const [confirmingSignOut, setConfirmingSignOut] = useState<Account | null>(
    null,
  );

  const signIn = (
    where: SignInDestinationOrLink,
    { accountId, another }: { accountId?: string; another?: boolean } = {},
  ) => {
    setPressed(accountId ?? NEW_ACCOUNT);
    connect.start(provider, {
      ...(accountId && { accountId }),
      ...(another === true && { another }),
      where,
    });
  };
  const cancelSignIn = () => {
    if (waitingIn === undefined && onCancel) {
      onCancel();
      return;
    }
    connect.cancel(provider);
  };
  const line =
    connect.phase(provider) === "checking" ? (
      <WaitingLine>Checking your {name} subscription</WaitingLine>
    ) : (
      (waitingLine ?? <SignInWaitingLine where={waitingIn ?? "external"} />)
    );

  const single = accounts.length === 1 ? accounts[0] : undefined;
  const isOff = (account: Account) =>
    account.signedIn && providerSwitch.isOff(account.id);
  const addAnother = (
    <DropdownMenuItem
      onSelect={() => {
        signIn("external", { another: true });
      }}
    >
      Add Another Account
    </DropdownMenuItem>
  );
  const actions = (account: Account, alone: boolean) => (
    <>
      <ProviderMoreMenu label={account.label}>
        {account.signedIn && !isOff(account) && (
          <DisableItem
            onSelect={() => {
              providerSwitch.setEnabled(
                AIProviderConfigIdSchema.parse(account.id),
                false,
              );
            }}
          />
        )}
        {alone && addAnother}
        <DropdownMenuItem
          onSelect={() => {
            setConfirmingSignOut(account);
          }}
        >
          Sign Out…
        </DropdownMenuItem>
      </ProviderMoreMenu>
      {account.signInAgain !== undefined ? (
        <SignInButton
          canSignInHere={connect.canSignInHere}
          label={account.signInAgain}
          onCancel={cancelSignIn}
          onCopyLink={() => {
            signIn("link", { accountId: account.id });
          }}
          onStart={(where) => {
            signIn(where, { accountId: account.id });
          }}
          variant="default"
          waiting={waiting === account.id}
        />
      ) : account.action !== undefined ? (
        account.action
      ) : isOff(account) ? (
        <Button
          onClick={() => {
            providerSwitch.setEnabled(
              AIProviderConfigIdSchema.parse(account.id),
              true,
            );
          }}
          size="sm"
        >
          Enable
        </Button>
      ) : (
        readyAction?.(account, alone)
      )}
    </>
  );
  /** What `detail` gives for an account, under the row's words. */
  const under = (content: ReactNode) =>
    content ? (
      <SettingsRowUnder className="pb-3">{content}</SettingsRowUnder>
    ) : null;

  return (
    <StateArrival state={arrival}>
      <SettingsRow
        // Disabled, the mark and the words gray and the buttons stay as they are.
        className={cn(
          single &&
            isOff(single) &&
            "*:not-last:opacity-50 *:not-last:grayscale",
        )}
        description={
          waiting === NEW_ACCOUNT || (single && waiting === single.id)
            ? line
            : single
              ? single.line(isOff(single))
              : accounts.length === 0
                ? emptyLine
                : undefined
        }
        lead={
          <SettingsRowLogo>
            <AIProviderIcon type={`${provider}-account`} />
          </SettingsRowLogo>
        }
        title={name}
        {...anchor}
      >
        {accounts.length === 0 || waiting === NEW_ACCOUNT ? (
          <SignInButton
            canSignInHere={connect.canSignInHere}
            label={accounts.length === 0 ? "Sign in" : "Add another account"}
            onCancel={cancelSignIn}
            onCopyLink={() => {
              signIn("link", { another: accounts.length > 0 });
            }}
            onStart={(where) => {
              signIn(where, { another: accounts.length > 0 });
            }}
            variant="default"
            waiting={waiting !== null}
          />
        ) : single ? (
          actions(single, true)
        ) : (
          <>
            <ProviderMoreMenu label={`${name} account`}>
              {addAnother}
            </ProviderMoreMenu>
            {headerActions}
          </>
        )}
      </SettingsRow>
      {accounts.length < 2 &&
        (!single || !isOff(single)) &&
        under(detail?.(waiting === NEW_ACCOUNT ? undefined : single))}
      {accounts.length > 1 && (
        <div className="-mt-1 flex flex-col pb-2">
          {accounts.map((account) => (
            <div key={account.id}>
              <SettingsRowUnder>
                <div className="flex min-h-10 items-center gap-3.5">
                  <p
                    className={cn(
                      "min-w-0 flex-1 text-caption text-muted-foreground",
                      isOff(account) && "opacity-50",
                    )}
                  >
                    {waiting === account.id
                      ? line
                      : account.line(isOff(account))}
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    {actions(account, false)}
                  </div>
                </div>
              </SettingsRowUnder>
              {!isOff(account) && under(detail?.(account))}
            </div>
          ))}
          {waiting === NEW_ACCOUNT && under(detail?.(undefined))}
        </div>
      )}
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setConfirmingSignOut(null);
          }
        }}
        open={confirmingSignOut !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader
            lead={<ProviderLead type={`${provider}-account`} />}
          >
            <AlertDialogTitle>
              Sign out of {confirmingSignOut?.label}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Chats on this account’s models will need another model. Signing in
              again brings it back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmingSignOut) {
                  onSignOut(confirmingSignOut);
                }
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </StateArrival>
  );
}
