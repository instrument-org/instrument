import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { ACCOUNT_NAME_MAX } from "@/client/components/window/account-dialog";
import { spokenMessage } from "@/client/lib/toast";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";

/** An account as its dialog edits it. */
interface NamedAccount {
  /** Its own address, which names it while the person hasn't. */
  address?: string;
  name?: string;
}

/**
 * Edit account for a ChatGPT, Claude or Grok account: what the person calls
 * it, with the subscription and address it is under the field. The dialog a
 * connected app's account has (`AccountDialog`), without the mark.
 */
export function PlanAccountDialog<Account extends NamedAccount>({
  account,
  onClose,
  onSetName,
  service,
}: {
  /** The account being edited; null while none is. */
  account: Account | null;
  onClose: () => void;
  /** Saves its name, empty for none. */
  onSetName: (account: Account, name: string) => Promise<unknown>;
  /** Whose subscription it is, such as "Claude". */
  service: string;
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open={account !== null}
    >
      {/* Mounted only while open, so the field starts from what is saved. */}
      {account ? (
        <PlanAccountForm
          account={account}
          onClose={onClose}
          onSetName={(name) => onSetName(account, name)}
          service={service}
        />
      ) : null}
    </Dialog>
  );
}

function PlanAccountForm({
  account: { address, name },
  onClose,
  onSetName,
  service,
}: {
  account: NamedAccount;
  onClose: () => void;
  onSetName: (name: string) => Promise<unknown>;
  service: string;
}) {
  const initial = name ?? address ?? "";
  const [value, setValue] = useState(initial);
  const nameField = useRef<HTMLInputElement>(null);
  const save = useMutation({ mutationFn: onSetName });
  const trimmed = value.trim();
  const isEdited = trimmed !== initial;
  const submit = () => {
    if (save.isPending) {
      return;
    }
    if (!isEdited) {
      onClose();
      return;
    }
    // Its own address typed back is no name of the person's.
    save.mutate(trimmed === address ? "" : trimmed, { onSuccess: onClose });
  };

  return (
    <DialogContent
      aria-describedby={undefined}
      edits={isEdited ? "unsaved" : undefined}
      maxWidth="28.75rem"
      // Selected, so typing replaces it.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        nameField.current?.focus();
        nameField.current?.select();
      }}
    >
      <DialogTitle>Edit account</DialogTitle>
      <DialogBody className="flex flex-col gap-2.5 pt-1">
        <Input
          aria-label="Account name"
          className="h-11 text-base font-medium placeholder:font-normal placeholder:text-muted-foreground/60 md:text-base"
          maxLength={ACCOUNT_NAME_MAX}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              submit();
            }
          }}
          placeholder={address ?? "Account name"}
          ref={nameField}
          value={value}
        />
        {save.isError ? (
          <p className="text-xs text-destructive" role="alert">
            {spokenMessage(save.error, ["BAD_REQUEST"]) ??
              "Couldn’t change the account"}
          </p>
        ) : null}
        <p className="truncate text-[13px] text-muted-foreground">
          {address === undefined ? service : `${service} · ${address}`}
        </p>
      </DialogBody>
      <DialogFooter>
        <CancelButton onClick={onClose} variant="ghost-muted">
          Cancel
        </CancelButton>
        <DefaultButton disabled={save.isPending} onClick={submit}>
          Save
        </DefaultButton>
      </DialogFooter>
    </DialogContent>
  );
}
