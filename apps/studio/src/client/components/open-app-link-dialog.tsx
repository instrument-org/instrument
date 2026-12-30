import { AppLead } from "@/client/components/toast-leads";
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
import { cn } from "@/client/lib/utils";
import { useState } from "react";

/**
 * Asks before a link hands its address to another app, as a browser does
 * before opening an external protocol: the link's words come from whoever
 * wrote the Markdown, so the question names the app and shows the address
 * the app is given. The box remembers the answer for every link the app's
 * scheme opens. With the app's icon beside the title, the address runs the
 * width of the dialog under both.
 */
export function OpenAppLinkDialog({
  address,
  appName,
  iconUrl,
  onOpen,
  onOpenChange,
  open,
}: {
  address: string;
  appName: string;
  /** The app's own icon, where the system gave one. */
  iconUrl: string | undefined;
  onOpen: (always: boolean) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const [always, setAlways] = useState(false);
  const shownAddress = (
    <AlertDialogDescription
      className={cn(
        "line-clamp-3 rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all",
        !iconUrl && "mt-1",
      )}
    >
      {address}
    </AlertDialogDescription>
  );
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent
        maxWidth="28rem"
        onExitComplete={() => {
          setAlways(false);
        }}
      >
        <AlertDialogHeader
          {...(iconUrl && { lead: <AppLead icon={iconUrl} name={appName} /> })}
        >
          <AlertDialogTitle>Open {appName}?</AlertDialogTitle>
          {!iconUrl && shownAddress}
        </AlertDialogHeader>
        {iconUrl && shownAddress}
        <label
          className={cn(
            "flex cursor-default items-center text-sm",
            iconUrl ? "gap-4" : "gap-2",
          )}
        >
          <span className={cn("flex justify-center", iconUrl && "w-12")}>
            <Checkbox
              checked={always}
              onCheckedChange={(value) => {
                setAlways(value === true);
              }}
            />
          </span>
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
