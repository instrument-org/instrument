import { InstrumentLead } from "@/client/components/toast-brand-leads";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { logOut } from "@/client/lib/log-out";
import { APP_NAME } from "@instrument-org/shared";
import { type ComponentProps } from "react";

/**
 * Sign out of the Instrument account, asking first: it ends the plan's models
 * for every chat on them, and the button sits where a pass through Settings
 * can catch it.
 */
export function LogOutButton(
  props: Omit<ComponentProps<typeof Button>, "children" | "onClick">,
) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button {...props}>Sign out</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader lead={<InstrumentLead />}>
          <AlertDialogTitle>Sign out of {APP_NAME}?</AlertDialogTitle>
          <AlertDialogDescription>
            You’ll need to sign in again to use {APP_NAME}’s AI models, web
            search, dictation and image generation.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              void logOut();
            }}
          >
            Sign out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
