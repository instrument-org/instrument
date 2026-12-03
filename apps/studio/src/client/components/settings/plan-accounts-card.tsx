import { AIProviderIcon } from "@/client/components/ai-provider-icon";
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
import { Card } from "@/client/components/ui/card";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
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

/** One account of a plan, as its card shows it. */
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
  action?: (size: "sm" | undefined) => ReactNode;
}

const NAMES: Record<PlanProvider, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
};

/**
 * A plan's accounts as a row among the providers, laid out like
 * `ProviderConfigListItem` so it reads as one of them: the mark, a name and a
 * line, and the actions at the right. One account reads like any other card;
 * several each get a line of their own under the name, and adding another is
 * in the more menu. Sign out forgets an account, and its button sits where a
 * pass through Settings can catch it, so it asks first.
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
  /** The card's `settingAnchor`, where a search for it lands. */
  anchor: ReturnType<typeof settingAnchor>;
  /** What settles the card in when it changes, such as a sign-in landing. */
  arrival: string | undefined;
  /** What goes under an account's line, such as its usage. */
  detail?: (account: Account | undefined) => ReactNode;
  /** The line while no account is signed in. */
  emptyLine: ReactNode;
  /** Beside the more menu while there are several accounts. */
  headerActions?: ReactNode;
  /** Gives up a sign-in this card did not start; the card's own cancels as it started. */
  onCancel?: () => void;
  onSignOut: (account: Account) => void;
  provider: PlanProvider;
  /** What a signed-in, enabled account offers beside its more menu. */
  readyAction?: (account: Account, size: "sm" | undefined) => ReactNode;
  /**
   * The account a sign-in under way is for, or `NEW_ACCOUNT`, when one this
   * card did not start is under way.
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
      <WaitingLine>Checking your {name} plan</WaitingLine>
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
      Add another account
    </DropdownMenuItem>
  );
  const actions = (account: Account, size?: "sm") => (
    <div className="flex shrink-0 items-center gap-2">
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
          size={size ?? "default"}
          waiting={waiting === account.id}
        />
      ) : account.action ? (
        account.action(size)
      ) : isOff(account) ? (
        <Button
          onClick={() => {
            providerSwitch.setEnabled(
              AIProviderConfigIdSchema.parse(account.id),
              true,
            );
          }}
          size={size}
          variant="outline"
        >
          Enable
        </Button>
      ) : (
        readyAction?.(account, size)
      )}
      <ProviderMoreMenu
        label={account.label}
        size={size === "sm" ? "icon-sm" : "icon"}
      >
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
        {size === undefined && addAnother}
        <DropdownMenuItem
          onSelect={() => {
            setConfirmingSignOut(account);
          }}
        >
          Sign out…
        </DropdownMenuItem>
      </ProviderMoreMenu>
    </div>
  );

  return (
    <StateArrival state={arrival}>
      <Card className="gap-0 p-4">
        <div className="flex items-start justify-between gap-4" {...anchor}>
          <div
            className={cn(
              "flex min-w-0 flex-1 items-start gap-3",
              single && isOff(single) && "opacity-50 grayscale",
            )}
          >
            <div className="flex h-6 w-8 shrink-0 items-center justify-center">
              <AIProviderIcon type={`${provider}-account`} />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="truncate font-medium text-foreground">
                {name} account
              </h3>
              {waiting === NEW_ACCOUNT || (single && waiting === single.id) ? (
                <p className="text-sm text-muted-foreground">{line}</p>
              ) : single ? (
                <p className="text-sm text-muted-foreground">
                  {single.line(isOff(single))}
                </p>
              ) : (
                accounts.length === 0 && (
                  <p className="text-sm text-muted-foreground">{emptyLine}</p>
                )
              )}
            </div>
          </div>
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
              size="default"
              variant="default"
              waiting={waiting !== null}
            />
          ) : single ? (
            actions(single)
          ) : (
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
              <ProviderMoreMenu label={`${name} account`}>
                {addAnother}
              </ProviderMoreMenu>
            </div>
          )}
        </div>
        {accounts.length < 2 && (!single || !isOff(single)) && (
          <div className="pl-11">
            {detail?.(waiting === NEW_ACCOUNT ? undefined : single)}
          </div>
        )}
        {accounts.length > 1 && (
          <div className="mt-1 flex flex-col gap-1 pl-11">
            {accounts.map((account) => (
              <div key={account.id}>
                <div className="flex min-h-8 items-center justify-between gap-4">
                  <p
                    className={cn(
                      "min-w-0 text-sm text-muted-foreground",
                      isOff(account) && "opacity-60",
                    )}
                  >
                    {waiting === account.id
                      ? line
                      : account.line(isOff(account))}
                  </p>
                  {actions(account, "sm")}
                </div>
                {!isOff(account) && detail?.(account)}
              </div>
            ))}
            {waiting === NEW_ACCOUNT && detail?.(undefined)}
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
            <AlertDialogHeader>
              <AlertDialogTitle>
                Sign out of {confirmingSignOut?.label}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Chats on this account’s models will need another model. Signing
                in again brings it back.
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
      </Card>
    </StateArrival>
  );
}
