import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { settingAnchor } from "@/client/components/settings/settings-index";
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
  ProviderMoreMenu,
  DisableItem,
  useProviderSwitch,
} from "@/client/components/settings/provider-switch";
import { cn } from "@/client/lib/utils";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { CHATGPT_USAGE_URL } from "@/client/lib/plan-account-stop";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { AIProviderConfigIdSchema, APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  SignInButton,
  SignInWaitingLine,
  WaitingLine,
} from "@/client/components/window/sign-in-button";
import { usePlanConnect } from "@/client/components/window/use-plan-connect";
import { type SignInDestination } from "@/client/components/window/use-sign-in-landing";
import { type ReactNode, useState } from "react";

/** Which button opened the browser: an account's, or the one adding a new one. */
const NEW_ACCOUNT = "new";

type Account = NonNullable<
  Exclude<
    RPCOutput["chatgptAccount"]["signIn"],
    { outcome: "failed" }
  >["account"]
>;

/**
 * The ChatGPT account as a row among the providers, laid out like
 * `ProviderConfigListItem` so it reads as one of them: the mark, a name and a
 * line, and the actions at the right. Several accounts each get a line of
 * their own under the name, and adding another is in the more menu.
 */
export function ChatGPTAccountCard() {
  const { data: status } = useQuery(
    rpcClient.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const openLink = useOpenExternalLink();
  const connect = usePlanConnect();
  const waitingIn = connect.waitingIn("chatgpt");
  // Which button opened the browser, while the flow is under way.
  const [pressed, setPressed] = useState<string>(NEW_ACCOUNT);
  const waiting = waitingIn === undefined ? null : pressed;

  const signOut = useMutation(
    rpcClient.chatgptAccount.signOut.mutationOptions(),
  );
  // Sign out forgets the account, and its button sits where a pass through
  // Settings can catch it, so it asks first.
  const [confirmingSignOut, setConfirmingSignOut] = useState<Account | null>(
    null,
  );

  const signIn = (where: SignInDestination, accountId?: string) => {
    setPressed(accountId ?? NEW_ACCOUNT);
    connect.start("chatgpt", { ...(accountId && { accountId }), where });
  };
  const cancelSignIn = () => {
    connect.cancel("chatgpt");
  };
  const waitingLine =
    connect.phase("chatgpt") === "checking" ? (
      <WaitingLine>Checking your ChatGPT plan</WaitingLine>
    ) : (
      <SignInWaitingLine where={waitingIn ?? "external"} />
    );

  const accounts = status?.accounts ?? [];
  const providerSwitch = useProviderSwitch();
  // One account reads like every other card, its line under the name and its
  // actions at the right; several each get a line of their own.
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const isOff = (account: Account) =>
    account.state === "signed-in" && providerSwitch.isOff(account.id);
  const actionsFor = (account: Account) => ({
    off: isOff(account),
    onCancelSignIn: cancelSignIn,
    onSetEnabled: (enabled: boolean) => {
      providerSwitch.setEnabled(
        AIProviderConfigIdSchema.parse(account.id),
        enabled,
      );
    },
    canSignInHere: connect.canSignInHere,
    onSignIn: (where: SignInDestination) => {
      signIn(where, account.id);
    },
    onSignOut: () => {
      setConfirmingSignOut(account);
    },
    waiting: waiting === account.id,
  });
  const addAnother = (
    <DropdownMenuItem
      onSelect={() => {
        signIn("external");
      }}
    >
      Add another account
    </DropdownMenuItem>
  );
  const manageUsage = (
    <Button
      onClick={() => {
        openLink(CHATGPT_USAGE_URL, { addReferral: false });
      }}
      variant="outline"
    >
      Manage usage
    </Button>
  );

  return (
    // The accounts signed in, so the card settles in when a sign-in finished
    // in the browser lands.
    <StateArrival
      state={status && accounts.map((account) => account.id).join(" ")}
    >
      <Card className="gap-0 p-4">
        <div
          className="flex items-start justify-between gap-4"
          {...settingAnchor("chatgpt-account")}
        >
          <div
            className={cn(
              "flex min-w-0 flex-1 items-start gap-3",
              single && isOff(single) && "opacity-50 grayscale",
            )}
          >
            <div className="flex h-6 w-8 shrink-0 items-center justify-center">
              <AIProviderIcon type="chatgpt-account" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="truncate font-medium text-foreground">
                ChatGPT account
              </h3>
              {waiting === NEW_ACCOUNT ? (
                <p className="text-sm text-muted-foreground">{waitingLine}</p>
              ) : single ? (
                <p className="truncate text-sm text-muted-foreground">
                  {waiting === single.id
                    ? waitingLine
                    : describe(single, isOff(single))}
                </p>
              ) : (
                accounts.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    Pay for ChatGPT Plus or Pro? Use it here.
                  </p>
                )
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {accounts.length === 0 || waiting === NEW_ACCOUNT ? (
              <SignInButton
                canSignInHere={connect.canSignInHere}
                label={
                  accounts.length === 0 ? "Sign in" : "Add another account"
                }
                onCancel={cancelSignIn}
                onStart={signIn}
                size="default"
                variant="default"
                waiting={waiting === NEW_ACCOUNT}
              />
            ) : single ? (
              <AccountActions
                account={single}
                {...actionsFor(single)}
                manageUsage={manageUsage}
              >
                {addAnother}
              </AccountActions>
            ) : (
              <>
                {manageUsage}
                <ProviderMoreMenu label="ChatGPT account">
                  {addAnother}
                </ProviderMoreMenu>
              </>
            )}
          </div>
        </div>
        {accounts.length > 1 && (
          <div className="mt-1 flex flex-col gap-1 pl-11">
            {accounts.map((account) => (
              <div
                className="flex min-h-8 items-center justify-between gap-4"
                key={account.id}
              >
                <p
                  className={cn(
                    "min-w-0 truncate text-sm text-muted-foreground",
                    isOff(account) && "opacity-60",
                  )}
                >
                  {waiting === account.id
                    ? waitingLine
                    : describe(account, isOff(account))}
                </p>
                <AccountActions
                  account={account}
                  {...actionsFor(account)}
                  size="sm"
                />
              </div>
            ))}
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
                    signOut.mutate({ accountId: confirmingSignOut.id });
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

/** An account's label, and where it stands when that needs saying. */
function describe(account: Account, off: boolean) {
  return `${account.label}${
    account.state === "plan-disabled"
      ? ` · ${APP_NAME} isn’t allowed to use this plan yet`
      : account.state === "signed-out"
        ? " · Signed out"
        : off
          ? ` · Disabled, so ${APP_NAME} won’t use it`
          : ""
  }`;
}

/**
 * What can be done with one account: sign in again or enable it when
 * it needs that, otherwise `manageUsage` when given, then its more menu with
 * `children` above Sign out.
 */
function AccountActions({
  account,
  canSignInHere,
  children,
  manageUsage,
  off,
  onCancelSignIn,
  onSetEnabled,
  onSignIn,
  onSignOut,
  size,
  waiting,
}: {
  account: Account;
  canSignInHere: boolean;
  children?: ReactNode;
  manageUsage?: ReactNode;
  off: boolean;
  onCancelSignIn: () => void;
  onSetEnabled: (enabled: boolean) => void;
  onSignIn: (where: SignInDestination) => void;
  onSignOut: () => void;
  /** `sm` on an account's own line under the name. */
  size?: "sm";
  waiting: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      {account.state !== "signed-in" ? (
        <SignInButton
          canSignInHere={canSignInHere}
          label={
            account.state === "plan-disabled"
              ? "Allow plan use"
              : "Sign in again"
          }
          onCancel={onCancelSignIn}
          onStart={onSignIn}
          size={size ?? "default"}
          waiting={waiting}
        />
      ) : off ? (
        <Button
          onClick={() => {
            onSetEnabled(true);
          }}
          size={size}
          variant="outline"
        >
          Enable
        </Button>
      ) : (
        manageUsage
      )}
      <ProviderMoreMenu
        label={account.label}
        size={size === "sm" ? "icon-sm" : "icon"}
      >
        {account.state === "signed-in" && !off && (
          <DisableItem
            onSelect={() => {
              onSetEnabled(false);
            }}
          />
        )}
        {children}
        <DropdownMenuItem onSelect={onSignOut}>Sign out…</DropdownMenuItem>
      </ProviderMoreMenu>
    </div>
  );
}
