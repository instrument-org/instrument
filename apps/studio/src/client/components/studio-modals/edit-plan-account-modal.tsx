import { editPlanAccountModalAtom } from "@/client/atoms/edit-plan-account-modal";
import { PlanAccountDialog } from "@/client/components/settings/plan-account-dialog";
import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { useAtom } from "jotai";

/** A subscription account's name, opened with `openEditPlanAccount`. */
export function EditPlanAccountModal() {
  const [editing, setEditing] = useAtom(editPlanAccountModalAtom);
  const accounts = useSignInAccounts();
  return (
    <PlanAccountDialog
      account={accounts.find(({ id }) => id === editing?.id) ?? null}
      onClose={() => {
        setEditing(null);
      }}
      provider={editing?.provider ?? "claude"}
    />
  );
}
