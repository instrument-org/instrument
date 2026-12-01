import {
  AppChipIcon,
  ChipBody,
  INLINE_CHIP_CLASS_NAME,
} from "@/client/components/inline-link";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  type AccountPick,
  accountMention,
  allAccountsWords,
  type ServiceAccount,
} from "@/client/lib/account-mention";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";

/**
 * A service's chip in its page's ask box, naming which of its accounts the
 * chat may use, with a menu to pick every one or one of them.
 */
export function AccountChip({
  accounts,
  name,
  onClosed,
  onPick,
  pick,
}: {
  accounts: readonly ServiceAccount[];
  name: string;
  /** Once the menu closes, for the box to take the keyboard back with the caret after its words. */
  onClosed: () => void;
  onPick: (pick: AccountPick) => void;
  pick: AccountPick;
}) {
  const shown = accountMention({ accounts, name, pick });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className={cn(
            INLINE_CHIP_CLASS_NAME,
            "cursor-default data-[state=open]:bg-muted",
          )}
          data-app={shown.slug}
          type="button"
        >
          <ChipBody icon={<AppChipIcon slug={shown.slug} />}>
            {shown.name}
          </ChipBody>
          <CaretDownIcon className="ml-0.5 inline size-3 align-[-1px] text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-56"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DropdownMenuCheckboxItem
          checked={pick.kind === "all"}
          onSelect={() => {
            onPick({ kind: "all" });
          }}
        >
          {allAccountsWords(accounts.length)}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {accounts.map((account) => (
          <DropdownMenuCheckboxItem
            checked={pick.kind === "one" && pick.slug === account.slug}
            key={account.slug}
            onSelect={() => {
              onPick({ kind: "one", slug: account.slug });
            }}
          >
            <span className="truncate">{account.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
