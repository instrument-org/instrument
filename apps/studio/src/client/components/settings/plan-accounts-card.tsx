import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { PlanSignOutDialog } from "@/client/components/plan-sign-out-dialog";
import { Button } from "@/client/components/ui/button";
import { StateArrival } from "@/client/components/state-arrival";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/client/components/ui/dropdown-menu";
import { PlanAccountDialog } from "@/client/components/settings/plan-account-dialog";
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
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { Fragment, type ReactNode, useState } from "react";

import { settingAnchor } from "./settings-index";

/** Which button started a sign-in: an account's, or the one adding a new one. */
export const NEW_ACCOUNT = "new";

/** One account of a plan, as its row shows it. */
export interface PlanCardAccount {
  /** Its own address, whatever the person calls it. */
  address?: string;
  id: string;
  label: string;
  /** Its line while it is the plan's one account, given whether it is disabled. */
  line: (off: boolean) => ReactNode;
  /** What the person calls it, where they named it. */
  name?: string;
  /** Why it can't be used, in a sentence under its line. */
  note?: string;
  /** Its plan's name, such as "Max". */
  plan?: string;
  /** Signed in and usable, so it can be disabled and enabled. */
  signedIn: boolean;
  /** How it stands beside its plan, such as when it has room again or that it is signed out. */
  standing?: ReactNode;
  /** The label of the button that signs it in again, when it needs one. */
  signInAgain?: string;
  /** How much of its plan is used, before its more menu while it is signed in and enabled. */
  usage?: ReactNode;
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
 * One account reads like any other row, with a link that adds another at the end of its line;
 * several each get a row of their own under the name, with a button that adds
 * another under them. Sign out forgets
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
  onSetName,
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
  /** What goes under an account's line, such as a code to sign in with. */
  detail?: (account: Account | undefined) => ReactNode;
  /** The line while no account is signed in. */
  emptyLine: ReactNode;
  /** Beside the plan's name while there are several accounts. */
  headerActions?: ReactNode;
  /** Gives up a sign-in this row did not start; the row's own cancels as it started. */
  onCancel?: () => void;
  /** Saves what the person calls an account, empty for no name. */
  onSetName: (account: Account, name: string) => Promise<unknown>;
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
  const [editing, setEditing] = useState<Account | null>(null);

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
  const showsUsage = (account: Account) =>
    account.usage !== undefined && account.signedIn && !isOff(account);
  const actions = (account: Account, alone: boolean) => (
    <>
      {showsUsage(account) && (
        <div className="mr-auto pr-1.5">{account.usage}</div>
      )}
      <ProviderMoreMenu label={account.label}>
        <DropdownMenuItem
          onSelect={() => {
            setEditing(account);
          }}
        >
          Edit Account…
        </DropdownMenuItem>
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
        <DropdownMenuSeparator />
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
      {/* A link to the account by its id finds its row, the only one there is too. */}
      <div {...(single && settingAnchor(`provider:${single.id}`))}>
        <SettingsRow
          // Disabled, the mark and the words gray and the buttons stay as they are.
          className={cn(
            single &&
              isOff(single) &&
              "*:not-last:opacity-50 *:not-last:grayscale",
            // As wide as an account's words below, with the lead before them,
            // and its usage under them with the menu at the right, as there.
            single &&
              showsUsage(single) &&
              "*:first:w-78.5 *:first:grow-9999 *:last:grow",
          )}
          description={
            accounts.length < 2 &&
            (waiting === NEW_ACCOUNT || (single && waiting === single.id)) ? (
              line
            ) : single ? (
              <LoneAccountLine
                onAddAnother={() => {
                  signIn("external", { another: true });
                }}
              >
                {single.line(isOff(single))}
              </LoneAccountLine>
            ) : accounts.length === 0 ? (
              emptyLine
            ) : undefined
          }
          lead={
            <SettingsRowLogo>
              <AIProviderIcon type={`${provider}-account`} />
            </SettingsRowLogo>
          }
          title={name}
          {...anchor}
        >
          {accounts.length > 1 ? (
            headerActions
          ) : accounts.length === 0 || waiting === NEW_ACCOUNT ? (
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
          ) : (
            single && actions(single, true)
          )}
        </SettingsRow>
      </div>
      {accounts.length < 2 &&
        (!single || !isOff(single)) &&
        under(detail?.(waiting === NEW_ACCOUNT ? undefined : single))}
      {accounts.length > 1 && (
        <div className="-mt-1 flex flex-col pb-2">
          {accounts.map((account) => (
            <div key={account.id} {...settingAnchor(`provider:${account.id}`)}>
              <SettingsRowUnder>
                {/* As tall with a second line as without, so usage arriving moves nothing. */}
                <div
                  className={cn(
                    "flex min-h-14 items-center gap-x-3.5",
                    showsUsage(account) && "flex-wrap gap-y-1.5 py-1.5",
                  )}
                >
                  <div
                    className={cn(
                      "min-w-0 text-caption text-muted-foreground",
                      // Its usage goes under the words where they would have less than this, whatever they say, so usage arriving moves nothing.
                      showsUsage(account) ? "w-68 grow-9999" : "flex-1",
                      isOff(account) && "opacity-50",
                    )}
                  >
                    <p className="truncate text-sm leading-5 font-medium text-foreground">
                      {account.label}
                    </p>
                    {waiting === account.id ? (
                      line
                    ) : (
                      <AccountLine account={account} off={isOff(account)} />
                    )}
                  </div>
                  {/* Fills the line only where the usage is under the words, so the menu stays at the right. */}
                  <div className="flex shrink-0 grow items-center justify-end gap-2">
                    {actions(account, false)}
                  </div>
                </div>
              </SettingsRowUnder>
              {!isOff(account) && under(detail?.(account))}
            </div>
          ))}
          <SettingsRowUnder className="pb-2">
            {waiting === NEW_ACCOUNT ? (
              <div className="flex min-h-8 items-center gap-3.5">
                <p className="min-w-0 flex-1 text-caption text-muted-foreground">
                  {line}
                </p>
                <Button onClick={cancelSignIn} size="sm" variant="outline">
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                onClick={() => {
                  signIn("external", { another: true });
                }}
                size="sm"
              >
                <PlusIcon />
                Add another account
              </Button>
            )}
          </SettingsRowUnder>
          {waiting === NEW_ACCOUNT && under(detail?.(undefined))}
        </div>
      )}
      <PlanAccountDialog
        account={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSetName={onSetName}
        service={name}
      />
      <PlanSignOutDialog
        account={confirmingSignOut}
        onClose={() => {
          setConfirmingSignOut(null);
        }}
        onSignOut={onSignOut}
        provider={provider}
      />
    </StateArrival>
  );
}

/**
 * The line of the plan's one account, and a link at its end that adds
 * another. The link goes to a line of its own where the two don't fit, and
 * the dot between them, which is in the margin the outer box clips, goes
 * with the space it had.
 */
function LoneAccountLine({
  children,
  onAddAnother,
}: {
  children: ReactNode;
  onAddAnother: () => void;
}) {
  return (
    <span className="block overflow-x-clip">
      <span className="-ml-3 flex flex-wrap">
        <span className="max-w-full min-w-0 pl-3">{children}</span>
        <span className="relative pl-3 before:absolute before:left-0 before:w-3 before:text-center before:content-['·']">
          <Button onClick={onAddAnother} variant="inline-link">
            Add another account
          </Button>
        </span>
      </span>
    </span>
  );
}

/** What is under an account's label where the plan has several: its address where the label is a name, its plan, and how it stands. */
function AccountLine({
  account: { address, name, note, plan, standing },
  off,
}: {
  account: PlanCardAccount;
  off: boolean;
}) {
  return (
    <>
      <AccountFacts
        facts={[plan, off ? "Disabled" : standing]}
        who={name && address}
      />
      {note && <p className="text-pretty">{note}</p>}
    </>
  );
}

/**
 * Who an account is, then what is so of it (its plan, when its limit
 * resets), on one line. Where they don't fit, who it is gives way first.
 */
export function AccountFacts({
  facts,
  who,
}: {
  facts: ReactNode[];
  who: string | undefined;
}) {
  const shown = facts.filter(Boolean);
  return who || shown.length > 0 ? (
    <span className="flex min-w-0">
      {who && <span className="min-w-0 shrink-9999 truncate">{who}</span>}
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">
        {shown.map((fact, index) => (
          <Fragment key={index}>
            {(who || index > 0) && " · "}
            {fact}
          </Fragment>
        ))}
      </span>
    </span>
  ) : null;
}
