import {
  StoppingChats,
  stoppingChatsClause,
  useStoppingChats,
} from "@/client/components/stopping-chats";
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
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import { labelWithAddress } from "@/client/lib/label-with-address";
import { useScheduledChatsHere } from "@/client/hooks/use-scheduled-chats-here";

/** An account to sign out of, and its address where the person's name for it is its label. */
interface SignedInAccount {
  address?: string;
  id: string;
  label: string;
  name?: string;
}

/**
 * Asks before signing out of a ChatGPT, Claude or Grok account, wherever it
 * is signed out of, naming the scheduled chats that would stop.
 */
export function PlanSignOutDialog<Account extends SignedInAccount>({
  account,
  onClose,
  onSignOut,
  provider,
}: {
  /** The account asked about; null while none is. */
  account: Account | null;
  onClose: () => void;
  onSignOut: (account: Account) => void;
  provider: PlanProvider;
}) {
  // Read ahead, so the dialog opens at its full height.
  useScheduledChatsHere();
  const { content, onExitComplete, openKey } = useDeferredModalState(account);
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open={account !== null}
    >
      {content && (
        <AlertDialogContent key={openKey} onExitComplete={onExitComplete}>
          <SignOutQuestion
            account={content}
            isOpen={account !== null}
            onSignOut={() => {
              onSignOut(content);
            }}
            provider={provider}
          />
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}

function SignOutQuestion({
  account,
  isOpen,
  onSignOut,
  provider,
}: {
  account: SignedInAccount;
  isOpen: boolean;
  onSignOut: () => void;
  provider: PlanProvider;
}) {
  const stopping = useStoppingChats(account.id, isOpen);
  return (
    <>
      <AlertDialogHeader lead={<ProviderLead type={`${provider}-account`} />}>
        <AlertDialogTitle>
          Sign out of {labelWithAddress(account)}?
        </AlertDialogTitle>
        <AlertDialogDescription>
          {stopping.chats.length === 0
            ? "Chats on this account’s models will need another model until you sign in again."
            : `Chats on this account’s models will need another model, and ${stoppingChatsClause(stopping.chats.length)} until you choose one or sign in again.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <StoppingChats stopping={stopping} />
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onSignOut}>Sign out</AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}
