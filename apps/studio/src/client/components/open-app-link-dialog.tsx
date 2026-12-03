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
import { Checkbox } from "@/client/components/ui/checkbox";
import { useState } from "react";

/**
 * Asks before a link hands its address to another app, as a browser does
 * before opening an external protocol: the link's words come from whoever
 * wrote the Markdown, so the question names the app and shows the address
 * the app is given. The box remembers the answer for every link the app's
 * scheme opens.
 */
export function OpenAppLinkDialog({
  address,
  appName,
  onOpen,
  onOpenChange,
  open,
}: {
  address: string;
  appName: string;
  onOpen: (always: boolean) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const [always, setAlways] = useState(false);
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent
        maxWidth="28rem"
        onExitComplete={() => {
          setAlways(false);
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Open {appName}?</AlertDialogTitle>
          <AlertDialogDescription className="line-clamp-3 rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all">
            {address}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex cursor-default items-center gap-2 text-sm">
          <Checkbox
            checked={always}
            onCheckedChange={(value) => {
              setAlways(value === true);
            }}
          />
          Always open {appName} links
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpen(always);
            }}
          >
            Open {appName}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
