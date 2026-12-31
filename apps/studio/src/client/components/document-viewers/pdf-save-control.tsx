import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";

import { Button } from "../ui/button";
import { ButtonGroup } from "../ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

/** Save, up while there is something to save, with what else can be done with the changes. */
export function PdfSaveControl({
  isSaving,
  onDiscard,
  onSave,
  onSaveCopy,
}: {
  isSaving: boolean;
  onDiscard: () => void;
  onSave: () => void;
  onSaveCopy: () => void;
}) {
  return (
    <ButtonGroup className="shrink-0">
      <Button
        className="h-7 px-2.5"
        disabled={isSaving}
        onClick={onSave}
        size="sm"
        type="button"
        variant="brand"
      >
        Save
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="More ways to save"
            className="h-7 w-auto px-1"
            size="icon-sm"
            type="button"
            variant="brand"
          >
            <CaretDownIcon className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={isSaving} onSelect={onSave}>
            Save
            <DropdownMenuShortcut>
              {formatAcceleratorText("CmdOrCtrl+S")}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSaveCopy}>
            Save a Copy…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isSaving} onSelect={onDiscard}>
            Discard Changes
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}
